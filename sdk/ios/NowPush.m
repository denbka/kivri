#import "NowPush.h"
#import "NowPushAssembly.h"
#import "NowPushPatch.h"
#import "NowPushLaunch.h"
#import <React/RCTBridgeModule.h>
#import <React/RCTReloadCommand.h>
#import <Security/Security.h>

typedef NS_ENUM(NSUInteger, LaunchPhase) {
  Automatic,  // Original bundleURL integration.
  Prepared,   // A silent wake must not start or fail a trial.
  Visible,
  Closed,     // The first user-facing screen is already in use.
  Reloading,
  Activated,
};

@interface NowPush () <RCTBridgeModule>
@property(nonatomic, readonly) BOOL usesActivatedBundle;
@end

@implementation NowPush

RCT_EXPORT_MODULE(NowPush)

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

static NSString *root;
static NSString *scope;
static NSURL *running;
static BOOL launched;
static BOOL mismatched;
static LaunchPhase phase;
// Never let a fallback bundle confirm a trial left on disk after a failed write.
static NSNumber *startedTrial;
static NSData *recoveryJournal;

- (instancetype)init {
  if ((self = [super init])) {
    @synchronized(NowPush.class) {
      _usesActivatedBundle = phase == Activated;
    }
  }
  return self;
}

static BOOL valid(NSString *s, NSString *pattern) {
  return [s isKindOfClass:NSString.class] &&
         [s rangeOfString:pattern options:NSRegularExpressionSearch].location != NSNotFound;
}

static id parse(NSData *data) {
  return data ? [NSJSONSerialization JSONObjectWithData:data
                                                options:NSJSONReadingMutableContainers
                                                  error:nil]
              : nil;
}

static NSString *binaryVersion(void) {
  id value = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"];
  return [value isKindOfClass:NSString.class] ? value : @"";
}

static BOOL compatibleJournal(id state) {
  NSString *version = binaryVersion();
  return version.length && [state isKindOfClass:NSDictionary.class] &&
         [version isEqual:state[@"binaryVersion"]];
}

- (NSDictionary *)constantsToExport {
  @synchronized(NowPush.class) {
    return @{@"bsdiff" : @"ENDSLEY/BSDIFF43", @"binaryVersion" : mismatched ? @"" : binaryVersion()};
  }
}

static NSURL *candidate(NSDictionary *entry) {
  if (![entry isKindOfClass:NSDictionary.class] ||
      ![entry[@"sequence"] isKindOfClass:NSNumber.class])
    return nil;

  long long sequence = [entry[@"sequence"] longLongValue];
  NSString *file = [entry[@"assembled"] isEqual:@YES] ? @"now.launch.js" : @"main.jsbundle";
  NSString *bundle = [NSString stringWithFormat:@"versions/%lld/CodePush/%@", sequence, file];
  NSString *path = [root stringByAppendingPathComponent:bundle];
  NSData *data = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedIfSafe error:nil];
  if (!data || ![NowPushDigest(data) isEqual:entry[@"bundleHash"]])
    return nil;
  return [NSURL fileURLWithPath:path];
}

static BOOL saveJournal(NSDictionary *journal, NSString *path) {
  NSData *bytes = [NSJSONSerialization dataWithJSONObject:journal options:0 error:nil];
  return [bytes writeToFile:path atomically:YES];
}

static void saveRecovery(NSDictionary *journal, NSString *path) {
  recoveryJournal = [NSJSONSerialization dataWithJSONObject:journal options:0 error:nil];
  if ([recoveryJournal writeToFile:path atomically:YES])
    recoveryJournal = nil;
}

static void failTrial(NSMutableDictionary *journal) {
  journal[@"failed"] = journal[@"trial"];
  [journal removeObjectForKey:@"trial"];
}

+ (NSURL *)resolveBundleURL:(NSString *)runtime deferred:(BOOL)deferred {
  @synchronized(self) {
    if (launched) {
      if (![runtime isEqual:scope])
        return nil;
      // The reload command makes RCTHost consult its URL provider again.
      if (phase == Reloading)
        phase = Activated;
      return running;
    }
    if (!valid(runtime, @"^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,99}$"))
      return nil;

    scope = runtime;
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *base =
        NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES)
            .firstObject;
    root =
        [base stringByAppendingPathComponent:[@"NowPush" stringByAppendingPathComponent:runtime]];
    if (![fm createDirectoryAtPath:root withIntermediateDirectories:YES attributes:nil error:nil])
      return nil;
    [[NSURL fileURLWithPath:root] setResourceValue:@YES
                                            forKey:NSURLIsExcludedFromBackupKey
                                             error:nil];
    launched = YES;
    phase = deferred ? Prepared : Automatic;

    NSString *path = [root stringByAppendingPathComponent:@"journal.json"];
    NSData *data = [NSData dataWithContentsOfFile:path];
    NSMutableDictionary *journal = parse(data);
    // A replacement binary may still have the old runtime directory. Preserve
    // its sequence floor and files, but run only the embedded JS in this case.
    if ((data || [fm fileExistsAtPath:path]) && !compatibleJournal(journal)) {
      mismatched = YES;
      return nil;
    }
    if (deferred)
      NowPushHoldLaunch();
    if (!journal)
      return nil;

    BOOL changed = !deferred && (journal[@"trial"] || journal[@"pending"]);
    if (!deferred && journal[@"trial"]) {
      // The previous launch stopped before the SDK could confirm it with ready().
      failTrial(journal);
    } else if (!deferred && journal[@"pending"]) {
      running = candidate(journal[@"pending"]);
      journal[running ? @"trial" : @"failed"] = journal[@"pending"];
      [journal removeObjectForKey:@"pending"];
    }

    if (running) {
      // Only execute the trial once its marker is durable.
      if (saveJournal(journal, path)) {
        startedTrial = journal[@"trial"][@"sequence"];
        return running;
      }
      journal[@"pending"] = journal[@"trial"];
      [journal removeObjectForKey:@"trial"];
    }

    running = candidate(journal[@"good"]);
    if (!running && journal[@"good"]) {
      [journal removeObjectForKey:@"good"];
      changed = YES;
    }
    if (changed)
      saveRecovery(journal, path);
    return running;
  }
}

+ (NSURL *)bundleURL:(NSString *)runtime {
  return [self resolveBundleURL:runtime deferred:NO];
}

+ (NSURL *)prepareBundleURL:(NSString *)runtime {
  return [self resolveBundleURL:runtime deferred:YES];
}

static BOOL beginLaunch(NSString *path) {
  if (phase != Prepared || !NowPushIsActive())
    return NO;
  phase = Visible;
  NSMutableDictionary *journal = parse(recoveryJournal ?: [NSData dataWithContentsOfFile:path]);
  if (journal && !compatibleJournal(journal))
    return NO;
  if (journal[@"trial"]) {
    failTrial(journal);
    saveRecovery(journal, path);
  }
  return YES;
}

static void activate(NSString *path, NSString *sequence, RCTPromiseResolveBlock resolve) {
  NSData *original = [NSData dataWithContentsOfFile:path];
  NSMutableDictionary *journal = parse(original);
  if (phase != Visible || recoveryJournal || !compatibleJournal(journal) ||
      journal[@"trial"] || journal[@"failed"]) {
    resolve(@NO);
    return;
  }
  NSDictionary *pending = journal[@"pending"];
  if (![pending isKindOfClass:NSDictionary.class] ||
      ![pending[@"sequence"] isKindOfClass:NSNumber.class] ||
      ![pending[@"sequence"] isEqual:journal[@"floor"]] ||
      ![[pending[@"sequence"] stringValue] isEqual:sequence]) {
    resolve(@NO);
    return;
  }

  // Hash on the native module queue. Only the final decision needs UIKit.
  NSURL *next = candidate(pending);
  dispatch_async(dispatch_get_main_queue(), ^{
    @synchronized(NowPush.class) {
      if (phase != Visible || !NowPushCanActivate() ||
          ![original isEqual:[NSData dataWithContentsOfFile:path]]) {
        resolve(@NO);
        return;
      }
      [journal removeObjectForKey:@"pending"];
      if (!next) {
        journal[@"failed"] = pending;
        saveRecovery(journal, path);
        resolve(@NO);
        return;
      }
      journal[@"trial"] = pending;
      if (!saveJournal(journal, path)) {
        resolve(@NO);
        return;
      }

      startedTrial = pending[@"sequence"];
      running = next;
      phase = Reloading;
    }
    resolve(@YES);
    RCTTriggerReloadCommandListeners(@"NowPush startup update");
  });
}

static BOOL verify(NSArray *input) {
  if (input.count != 3)
    return NO;

  NSData *der = [[NSData alloc] initWithBase64EncodedString:input[0] options:0];
  NSData *sig = [[NSData alloc] initWithBase64EncodedString:input[2] options:0];
  NSData *msg = [input[1] dataUsingEncoding:NSASCIIStringEncoding];
  if (!der || !sig || !msg)
    return NO;

  NSDictionary *attrs = @{
    (__bridge id)kSecAttrKeyType : (__bridge id)kSecAttrKeyTypeRSA,
    (__bridge id)kSecAttrKeyClass : (__bridge id)kSecAttrKeyClassPublic
  };
  SecKeyRef key =
      SecKeyCreateWithData((__bridge CFDataRef)der, (__bridge CFDictionaryRef)attrs, NULL);
  if (!key)
    return NO;

  BOOL ok = SecKeyGetBlockSize(key) >= 256 &&
            SecKeyVerifySignature(key, kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
                                  (__bridge CFDataRef)msg, (__bridge CFDataRef)sig, NULL);
  CFRelease(key);
  return ok;
}

static void prune(NSSet *keep) {
  NSString *path = [root stringByAppendingPathComponent:@"journal.json"];
  NSDictionary *journal = parse([NSData dataWithContentsOfFile:path]);
  if (!compatibleJournal(journal) || journal[@"trial"] || journal[@"failed"] ||
      ![journal[@"pending"] isKindOfClass:NSDictionary.class])
    return;

  NSNumber *next = journal[@"pending"][@"sequence"];
  NSDictionary *good = journal[@"good"];
  if (![next isKindOfClass:NSNumber.class] || ![next isEqual:journal[@"floor"]] ||
      (good && (![good isKindOfClass:NSDictionary.class] ||
                ![good[@"sequence"] isKindOfClass:NSNumber.class])))
    return;

  // React may load an asset long after startup. Protect the running directory
  // independently of the current journal and the last confirmed fallback.
  NSURL *version = running.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent;
  NSString *active = version.lastPathComponent;
  NSString *fallback = [good[@"sequence"] stringValue];
  NSFileManager *fm = NSFileManager.defaultManager;
  NSString *cache = [root stringByAppendingPathComponent:@"cache"];
  for (NSString *name in [fm contentsOfDirectoryAtPath:cache error:nil]) {
    if (![keep containsObject:name])
      [fm removeItemAtPath:[cache stringByAppendingPathComponent:name] error:nil];
  }

  NSString *versions = [root stringByAppendingPathComponent:@"versions"];
  for (NSString *name in [fm contentsOfDirectoryAtPath:versions error:nil]) {
    if ([name isEqual:active] || [name isEqual:fallback] ||
        !valid(name, @"^[1-9][0-9]{0,15}$") || name.longLongValue >= next.longLongValue)
      continue;
    [fm removeItemAtPath:[versions stringByAppendingPathComponent:name] error:nil];
  }
}

RCT_REMAP_METHOD(call,
                 call:(NSString *)op
                 key:(NSString *)key
                 data:(NSString *)data
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject) {
  @synchronized(NowPush.class) {
    // A retired host might still have queued work during React's reload.
    // In particular it must never be able to confirm the new host's trial.
    if (phase == Reloading || (phase == Activated && !self.usesActivatedBundle)) {
      reject(@"storage", @"React host was replaced", nil);
      return;
    }
    [self handle:op key:key data:data resolver:resolve rejecter:reject];
  }
}

- (void)handle:(NSString *)op
           key:(NSString *)key
          data:(NSString *)data
      resolver:(RCTPromiseResolveBlock)resolve
      rejecter:(RCTPromiseRejectBlock)reject {
  if (!root || ![key hasPrefix:[scope stringByAppendingString:@"/"]]) {
    reject(@"runtime", @"Check NowPush runtime in AppDelegate", nil);
    return;
  }

  if (mismatched && ![op isEqual:@"finishLaunch"]) {
    reject(@"storage", @"Journal version changed. Rebuild with a new runtime.", nil);
    return;
  }

  if ([op isEqual:@"capabilities"]) {
    resolve(@"split");
    return;
  }

  if ([op isEqual:@"embeddedHash"] || [op isEqual:@"applyHermes"] || [op isEqual:@"reuseBlocks"]) {
    NSURL *bundle = [NSBundle.mainBundle URLForResource:@"main" withExtension:@"jsbundle"];
    if ([op isEqual:@"embeddedHash"]) {
      resolve(NowPushEmbeddedHash(bundle));
      return;
    }
    id plan = parse([data dataUsingEncoding:NSUTF8StringEncoding]);
    NSString *journal = [root stringByAppendingPathComponent:@"journal.json"];
    id state = parse([NSData dataWithContentsOfFile:journal]);
    NSDictionary *good = compatibleJournal(state) ? state[@"good"] : nil;
    if ([op isEqual:@"reuseBlocks"])
      resolve(NowPushReuseBlocks(root, bundle, good, plan));
    else
      resolve(NowPushApplyHermes(root, bundle, good, plan));
    return;
  }

  if ([op isEqual:@"cached"] || [op isEqual:@"join"]) {
    id args = parse([data dataUsingEncoding:NSUTF8StringEncoding]);
    NSString *target = [key substringFromIndex:scope.length + 1];
    id result = [op isEqual:@"cached"] ? NowPushCached(root, args) : NowPushJoin(root, target, args);
    if (!result) {
      reject(@"storage", @"Invalid file assembly or source digest mismatch", nil);
      return;
    }
    resolve(result);
    return;
  }

  if ([op isEqual:@"nonce"]) {
    resolve([[NSUUID UUID] UUIDString]);
    return;
  }

  if ([op isEqual:@"installationId"]) {
    // Keep the random identifier with this runtime, outside the JS file API.
    NSString *path = [root stringByAppendingPathComponent:@"installation"];
    if (![NSFileManager.defaultManager fileExistsAtPath:path]) {
      [NSUUID.UUID.UUIDString writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    }
    NSString *value = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
    NSUUID *identifier = value ? [[NSUUID alloc] initWithUUIDString:value] : nil;
    if (identifier)
      resolve(identifier.UUIDString);
    else
      reject(@"storage", @"Cannot read the NowPush installation ID", nil);
    return;
  }

  if ([op isEqual:@"verify"]) {
    resolve(@(verify(parse([data dataUsingEncoding:NSUTF8StringEncoding]))));
    return;
  }

  if ([op isEqual:@"prune"]) {
    NSArray *items = parse([data dataUsingEncoding:NSUTF8StringEncoding]);
    prune([NSSet setWithArray:items]);
    resolve(nil);
    return;
  }

  NSFileManager *fm = NSFileManager.defaultManager;
  NSString *rel = [key substringFromIndex:scope.length + 1];
  if (!valid(
          rel,
          @"^(journal[.]json|cache/[a-f0-9]{64}|versions/[0-9]+/CodePush/[A-Za-z0-9._@+ /-]+)$") ||
      [[rel componentsSeparatedByString:@"/"] containsObject:@".."]) {
    reject(@"path", @"Invalid update path", nil);
    return;
  }
  NSString *path = [root stringByAppendingPathComponent:rel];
  if ([rel isEqual:@"journal.json"] && [op isEqual:@"beginLaunch"]) {
    dispatch_async(dispatch_get_main_queue(), ^{
      @synchronized(NowPush.class) {
        resolve(@(beginLaunch(path)));
      }
    });
    return;
  }
  if ([rel isEqual:@"journal.json"] && [op isEqual:@"activate"]) {
    activate(path, data, resolve);
    return;
  }
  if ([rel isEqual:@"journal.json"] && [op isEqual:@"finishLaunch"]) {
    if (phase == Prepared || phase == Visible)
      phase = Closed;
    NowPushFinishLaunch();
    resolve(nil);
    return;
  }
  if ([op isEqual:@"read"]) {
    BOOL isJournal = [rel isEqual:@"journal.json"];
    if (isJournal && recoveryJournal) {
      if (![recoveryJournal writeToFile:path atomically:YES]) {
        reject(@"storage", @"Cannot persist launch recovery", nil);
        return;
      }
      recoveryJournal = nil;
    }
    NSData *bytes = [NSData dataWithContentsOfFile:path];
    if (isJournal && bytes) {
      NSDictionary *state = parse(bytes);
      if (!compatibleJournal(state) ||
          (state[@"trial"] && (![state[@"trial"] isKindOfClass:NSDictionary.class] ||
           ![startedTrial isEqual:state[@"trial"][@"sequence"]]))) {
        reject(@"storage", @"Journal does not match the running trial", nil);
        return;
      }
    }
    if (!bytes && [fm fileExistsAtPath:path]) {
      reject(@"storage", @"Unreadable file", nil);
      return;
    }
    resolve([bytes base64EncodedStringWithOptions:0]);
    return;
  }

  if ([op isEqual:@"write"] || [op isEqual:@"putBlock"]) {
    NSError *err = nil;
    NSData *bytes = [[NSData alloc] initWithBase64EncodedString:data options:0];
    if ([rel isEqual:@"journal.json"] && !compatibleJournal(parse(bytes))) {
      reject(@"storage", @"Cannot write a journal for a different binary", nil);
      return;
    }
    if ([op isEqual:@"putBlock"] &&
        (!bytes.length || bytes.length > 131072 ||
         ![rel isEqual:[@"cache/" stringByAppendingString:NowPushDigest(bytes)]])) {
      reject(@"storage", @"Chunk mismatch", nil);
      return;
    }
    if (bytes &&
        [fm createDirectoryAtPath:path.stringByDeletingLastPathComponent
            withIntermediateDirectories:YES
                             attributes:nil
                                  error:&err] &&
        [bytes writeToFile:path options:NSDataWritingAtomic error:&err]) {
      resolve(nil);
      return;
    }
    reject(@"storage", @"Write failed", err);
    return;
  }

  reject(@"op", @"Invalid operation", nil);
}

@end
