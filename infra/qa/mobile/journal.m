// Host-side macOS test of the actual iOS loader. Redirect only its sandbox root.
#import <Foundation/Foundation.h>
#import <sys/stat.h>
#define NSSearchPathForDirectoriesInDomains(...) @[NSProcessInfo.processInfo.environment[@"QA_ROOT"]]
#import "NowPush.m"
#undef NSSearchPathForDirectoriesInDomains

static NSInteger reloads;
static NSURL *reloaded;
static BOOL active = YES;
static BOOL expired;

BOOL NowPushIsActive(void) { return active; }
BOOL NowPushCanActivate(void) { return active && !expired; }
void NowPushHoldLaunch(void) {}
void NowPushFinishLaunch(void) {}

void RCTTriggerReloadCommandListeners(NSString *reason) {
  assert(NSThread.isMainThread && reason.length);
  reloads++;
  reloaded = [NowPush prepareBundleURL:@"ios-1"];
}

static void resetProcess(void) {
  launched = NO;
  mismatched = NO;
  running = nil;
  startedTrial = nil;
  recoveryJournal = nil;
}

static id call(NowPush *host, NSString *op, NSString *data, BOOL expectFailure) {
  __block id result;
  __block BOOL rejected = NO;
  [host call:op key:@"ios-1/journal.json" data:data
      resolver:^(id value) {
        result = value;
      }
      rejecter:^(NSString *code, NSString *message, NSError *error) {
        rejected = [code isEqual:@"storage"];
      }];
  NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:1];
  while (!result && !rejected && limit.timeIntervalSinceNow > 0)
    [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:limit];
  assert(rejected == expectFailure && (result != nil) != expectFailure);
  return result;
}

static NSDictionary *readState(BOOL expectFailure) {
  NSString *raw = call([NowPush new], @"read", @"", expectFailure);
  return raw ? parse([[NSData alloc] initWithBase64EncodedString:raw options:0]) : nil;
}

static void testDeferredLaunch(NSString *dir, NSString *path, NSDictionary *good) {
  NSString *files = [dir stringByAppendingPathComponent:@"versions/2/CodePush"];
  NSString *file = [files stringByAppendingPathComponent:@"main.jsbundle"];
  assert([NSFileManager.defaultManager createDirectoryAtPath:files
      withIntermediateDirectories:YES attributes:nil error:NULL]);
  NSData *bundle = [@"updated" dataUsingEncoding:NSUTF8StringEncoding];
  assert([bundle writeToFile:file atomically:YES]);
  NSDictionary *pending = @{@"sequence": @2, @"bundleHash": NowPushDigest(bundle)};
  NSDictionary *staged = @{
    @"good": good, @"pending": pending, @"floor": @2, @"binaryVersion": @"1.0.0"
  };
  assert([binaryVersion() isEqual:@"1.0.0"]);
  for (NSString *version in @[@"", @"1.0", @"2.0.0"]) {
    NSMutableDictionary *old = staged.mutableCopy;
    old[@"binaryVersion"] = version.length ? version : nil;
    NSData *original = [NSJSONSerialization dataWithJSONObject:old options:0 error:NULL];
    assert([original writeToFile:path atomically:YES]);
    for (int deferred = 0; deferred < 2; deferred++) {
      resetProcess();
      assert(![NowPush resolveBundleURL:@"ios-1" deferred:deferred]);
      assert(mismatched && !startedTrial && !running && !recoveryJournal);
      assert([[[NowPush new] constantsToExport][@"binaryVersion"] isEqual:@""]);
      readState(YES);
      assert([[NSData dataWithContentsOfFile:path] isEqual:original]);
    }
  }
  puts("An unbound or changed application version preserves the journal and runs embedded JS");
  assert(saveJournal(staged, path));

  // Silent wakes leave the pending entry untouched, even across process restarts.
  for (int i = 0; i < 2; i++) {
    resetProcess();
    assert([[NowPush prepareBundleURL:@"ios-1"] isEqual:candidate(good)]);
    assert([readState(NO) isEqual:staged]);
    assert([[[NowPush new] constantsToExport][@"binaryVersion"] isEqual:@"1.0.0"]);
    call([NowPush new], @"write", @"e30=", YES);
    assert([readState(NO) isEqual:staged]);
    assert(![call([NowPush new], @"activate", @"2", NO) boolValue]);
  }
  NowPush *host = [NowPush new];
  active = NO;
  assert(![call(host, @"beginLaunch", @"", NO) boolValue]);
  active = YES;
  assert([call(host, @"beginLaunch", @"", NO) boolValue]);
  assert(![call(host, @"beginLaunch", @"", NO) boolValue]);
  assert(![call(host, @"activate", @"1", NO) boolValue]);
  active = NO;
  assert(![call(host, @"activate", @"2", NO) boolValue]);
  active = YES;
  expired = YES;
  assert(![call(host, @"activate", @"2", NO) boolValue]);
  expired = NO;
  assert(chmod(dir.fileSystemRepresentation, 0555) == 0);
  assert(![call(host, @"activate", @"2", NO) boolValue]);
  assert(chmod(dir.fileSystemRepresentation, 0755) == 0);
  assert([readState(NO) isEqual:staged] && !startedTrial && !reloads);
  assert([call(host, @"activate", @"2", NO) boolValue]);
  assert([parse([NSData dataWithContentsOfFile:path])[@"trial"] isEqual:pending]);
  call(host, @"read", @"", YES);

  assert(reloads == 1 && [reloaded.path isEqual:file]);
  assert([[NowPush bundleURL:@"ios-1"] isEqual:reloaded]);
  call(host, @"read", @"", YES);
  call(host, @"write", @"e30=", YES);
  NowPush *next = [NowPush new];
  assert(![call(next, @"beginLaunch", @"", NO) boolValue]);
  assert(![call(next, @"activate", @"2", NO) boolValue]);
  assert([readState(NO)[@"trial"] isEqual:pending]);

  // A prior crash is accounted for only when a visible launch starts.
  resetProcess();
  assert([[NowPush prepareBundleURL:@"ios-1"] isEqual:candidate(good)]);
  readState(YES);
  assert([parse([NSData dataWithContentsOfFile:path])[@"trial"] isEqual:pending]);
  assert([call([NowPush new], @"beginLaunch", @"", NO) boolValue]);
  assert([readState(NO)[@"failed"] isEqual:pending]);

  resetProcess();
  assert(saveJournal(staged, path));
  assert([[NSData data] writeToFile:file atomically:YES]);
  assert([[NowPush prepareBundleURL:@"ios-1"] isEqual:candidate(good)]);
  assert([call([NowPush new], @"beginLaunch", @"", NO) boolValue]);
  assert(![call([NowPush new], @"activate", @"2", NO) boolValue]);
  assert([readState(NO)[@"failed"] isEqual:pending] && reloads == 1);
  puts("Silent wake, visible launch, one reload, host isolation and trial rollback passed");

  // Simulate a later state while assets from the running bundle are still in use.
  NSString *(^asset)(int) = ^NSString *(int sequence) {
    return [dir stringByAppendingPathComponent:
        [NSString stringWithFormat:@"versions/%d/CodePush/late.png", sequence]];
  };
  for (int i = 1; i <= 5; i++) {
    assert([NSFileManager.defaultManager createDirectoryAtPath:asset(i).stringByDeletingLastPathComponent
        withIntermediateDirectories:YES attributes:nil error:NULL]);
    assert([bundle writeToFile:asset(i) atomically:YES]);
  }
  assert(saveJournal(@{
    @"good": @{@"sequence": @3}, @"pending": @{@"sequence": @4},
    @"floor": @4, @"binaryVersion": @"1.0.0"
  }, path));
  prune([NSSet set]);
  for (int i = 1; i <= 5; i++) {
    NSData *value = [NSData dataWithContentsOfFile:asset(i)];
    assert(i == 2 ? !value : [value isEqual:bundle]);
  }
  puts("Prune retained running assets, fallback, pending and newer versions");
}

int main(void) {
  @autoreleasepool {
    NSString *base = NSProcessInfo.processInfo.environment[@"QA_ROOT"];
    assert(base.length && getuid() != 0);
    NSString *dir = [base stringByAppendingPathComponent:@"NowPush/ios-1"];
    NSString *files = [dir stringByAppendingPathComponent:@"versions/1/CodePush"];
    NSString *file = [files stringByAppendingPathComponent:@"main.jsbundle"];
    NSString *path = [dir stringByAppendingPathComponent:@"journal.json"];
    assert([NSFileManager.defaultManager createDirectoryAtPath:files
        withIntermediateDirectories:YES attributes:nil error:NULL]);
    NSData *bundle = [@"good" dataUsingEncoding:NSUTF8StringEncoding];
    assert([bundle writeToFile:file atomically:YES]);
    NSDictionary *journal = @{
      @"binaryVersion": @"1.0.0",
      @"good": @{@"sequence": @1, @"bundleHash": NowPushDigest(bundle)},
      @"trial": @{@"sequence": @2}, @"floor": @2
    };
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:journal options:0 error:NULL];
    assert([encoded writeToFile:path atomically:YES]);

    // Old trial marker survives a failed rollback write. Fallback cannot confirm it.
    assert(chmod(dir.fileSystemRepresentation, 0555) == 0);
    assert([NowPush bundleURL:@"ios-1"] != nil);
    assert(recoveryJournal && !startedTrial);
    readState(YES);
    assert(chmod(dir.fileSystemRepresentation, 0755) == 0);
    NSString *installation = call([NowPush new], @"installationId", @"", NO);
    assert([[NSUUID alloc] initWithUUIDString:installation]);
    assert([installation isEqual:call([NowPush new], @"installationId", @"", NO)]);
    NSDictionary *state = readState(NO);
    assert(!state[@"trial"] && [state[@"failed"][@"sequence"] isEqual:@2]);
    assert([state[@"good"][@"sequence"] isEqual:@1] && [state[@"floor"] isEqual:@2]);
    assert([parse([NSData dataWithContentsOfFile:path]) isEqual:state]);

    // On the next start the confirmed bundle has been damaged.
    resetProcess();
    assert([[NSData data] writeToFile:file atomically:YES]);
    assert([NowPush bundleURL:@"ios-1"] == nil);
    state = readState(NO);
    assert(!state[@"good"] && !state[@"trial"] && [state[@"floor"] isEqual:@2]);
    puts("Launch recovery and invalid bundle fallback passed");

    assert([bundle writeToFile:file atomically:YES]);
    testDeferredLaunch(dir, path, journal[@"good"]);
  }
  return 0;
}
