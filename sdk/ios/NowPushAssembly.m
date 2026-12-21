#import "NowPushAssembly.h"
#import <CommonCrypto/CommonDigest.h>
#include <stdio.h>

static NSString *hex(const unsigned char *bytes) {
  NSMutableString *result = [NSMutableString stringWithCapacity:64];
  for (int i = 0; i < CC_SHA256_DIGEST_LENGTH; i++)
    [result appendFormat:@"%02x", bytes[i]];
  return result;
}

static BOOL matches(NSString *text, NSString *pattern) {
  return [text isKindOfClass:NSString.class] &&
         [text rangeOfString:pattern options:NSRegularExpressionSearch].length == text.length &&
         text.length > 0;
}

static BOOL versionFile(NSString *name) {
  if (!matches(name, @"^versions/[0-9]+/CodePush/[A-Za-z0-9._@+ /-]+$"))
    return NO;
  for (NSString *part in [name componentsSeparatedByString:@"/"]) {
    if (!part.length || [part isEqual:@"."] || [part isEqual:@".."])
      return NO;
  }
  return YES;
}

static NSData *verified(NSString *root, NSString *name, NSString *hash, NSUInteger limit) {
  NSString *path = [root stringByAppendingPathComponent:name];
  NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
  if (![attrs.fileType isEqual:NSFileTypeRegular] || attrs.fileSize > limit)
    return nil;
  NSData *data = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedIfSafe error:nil];
  if (!data || data.length > limit)
    return nil;
  unsigned char digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.bytes, (CC_LONG)data.length, digest);
  return [hex(digest) isEqual:hash] ? data : nil;
}

NSDictionary *NowPushCached(NSString *root, NSArray *items) {
  if (![items isKindOfClass:NSArray.class])
    return nil;
  NSMutableDictionary *hits = [NSMutableDictionary dictionary];
  for (NSString *hash in items) {
    @autoreleasepool {
      if (!matches(hash, @"^[a-f0-9]{64}$"))
        return nil;
      if (verified(root, [@"cache/" stringByAppendingString:hash], hash, 131072))
        hits[hash] = @YES;
    }
  }
  return hits;
}

static NSData *source(NSString *root, NSString *target, NSDictionary *part, BOOL launch, NSUInteger remaining) {
  if (![part isKindOfClass:NSDictionary.class])
    return nil;
  NSString *text = part[@"text"];
  if (text) {
    if (!launch || ![text isKindOfClass:NSString.class] || text.length > 4096)
      return nil;
    return [text dataUsingEncoding:NSASCIIStringEncoding];
  }
  NSString *hash = part[@"digest"];
  NSString *path = part[@"path"];
  if (!matches(hash, @"^[a-f0-9]{64}$") || ![path isKindOfClass:NSString.class])
    return nil;
  if (launch) {
    NSString *prefix = [target.stringByDeletingLastPathComponent stringByAppendingString:@"/"];
    if (!versionFile(path) || ![path hasPrefix:prefix] || [path isEqual:target])
      return nil;
  } else if (![path isEqual:[@"cache/" stringByAppendingString:hash]]) {
    return nil;
  }
  return verified(root, path, hash, remaining);
}

// Copy one verified input at a time. Rename only after every part has passed.
// No application bytes need to round-trip through the JavaScript bridge.
NSString *NowPushJoin(NSString *root, NSString *target, NSDictionary *plan) {
  if (!versionFile(target) || ![plan isKindOfClass:NSDictionary.class] ||
      ![plan[@"parts"] isKindOfClass:NSArray.class] || ![plan[@"size"] isKindOfClass:NSNumber.class])
    return nil;
  BOOL launch = [target hasSuffix:@"/CodePush/now.launch.js"];
  NSUInteger remaining = [plan[@"size"] unsignedIntegerValue];
  if (remaining > (launch ? 48 : 300) * 1024 * 1024 || [plan[@"parts"] count] > 20000)
    return nil;

  NSFileManager *fm = NSFileManager.defaultManager;
  NSString *path = [root stringByAppendingPathComponent:target];
  NSString *dir = path.stringByDeletingLastPathComponent;
  if (![fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil])
    return nil;
  NSString *temp = [dir stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
  NSOutputStream *out = [NSOutputStream outputStreamToFileAtPath:temp append:NO];
  CC_SHA256_CTX hash;
  CC_SHA256_Init(&hash);
  [out open];
  @try {
    for (NSDictionary *part in plan[@"parts"]) {
      @autoreleasepool {
        NSData *bytes = source(root, target, part, launch, remaining);
        if (!bytes || bytes.length > remaining)
          return nil;
        NSUInteger offset = 0;
        while (offset < bytes.length) {
          NSInteger count = [out write:(const uint8_t *)bytes.bytes + offset maxLength:bytes.length - offset];
          if (count < 1)
            return nil;
          offset += count;
        }
        remaining -= bytes.length;
        CC_SHA256_Update(&hash, bytes.bytes, (CC_LONG)bytes.length);
      }
    }
    [out close];
    if (remaining || out.streamError || rename(temp.fileSystemRepresentation, path.fileSystemRepresentation) != 0)
      return nil;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256_Final(digest, &hash);
    return hex(digest);
  } @finally {
    [out close];
    [fm removeItemAtPath:temp error:nil];
  }
}
