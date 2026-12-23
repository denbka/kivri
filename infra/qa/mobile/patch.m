// Host exercise of the real, streaming iOS decoder and native file assembly.
#import "NowPushPatch.h"
#import "NowPushAssembly.h"
#ifdef PATCH_REFERENCE
#include "include/HotUpdaterPatch.h"
#endif

static NSString *const target = @"versions/2/CodePush/main.jsbundle";

static void check(NSString *dir, NSString *root, NSString *name) {
  NSString *prefix = [[dir stringByAppendingPathComponent:@"ios"] stringByAppendingPathComponent:name];
  NSURL *base = [NSURL fileURLWithPath:[prefix stringByAppendingString:@".base"]];
  NSData *data = [NSData dataWithContentsOfFile:[prefix stringByAppendingString:@".json"]];
  NSMutableDictionary *plan = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingMutableContainers error:nil];
  assert(plan && [NowPushEmbeddedHash(base) isEqual:plan[@"base"]]);

  plan[@"sequence"] = @2;
  NSFileManager *fm = NSFileManager.defaultManager;
  NSString *source = [root stringByAppendingPathComponent:@"versions/1/CodePush/main.jsbundle"];
  assert([fm createDirectoryAtPath:source.stringByDeletingLastPathComponent
      withIntermediateDirectories:YES attributes:nil error:nil]);
  assert([fm copyItemAtPath:base.path toPath:source error:nil]);
  NSDictionary *good = @{@"sequence": @1, @"bundleHash": plan[@"base"]};

#ifdef PATCH_REFERENCE
  const int warmup = 4, samples = 30;
  NSString *other = [root stringByAppendingPathComponent:@"reference.hbc"];
  NSString *patchFile = [prefix stringByAppendingString:@".bsdiff"];
  void (^control)(int) = ^(int i) {
    double start = NSProcessInfo.processInfo.systemUptime;
    assert([NowPushEmbeddedHash([NSURL fileURLWithPath:source]) isEqual:plan[@"base"]]);
    assert([NowPushDigest([NSData dataWithContentsOfFile:patchFile]) isEqual:plan[@"hash"]]);
    const char *why = NULL;
    assert(HotUpdaterApplyPatch(patchFile.fileSystemRepresentation, source.fileSystemRepresentation,
                                other.fileSystemRepresentation, &why) == 1);
    NSString *actual = NowPushEmbeddedHash([NSURL fileURLWithPath:other]);
    double end = NSProcessInfo.processInfo.systemUptime;
    assert([actual isEqual:plan[@"target"]]);
    if (i > 0) printf("ios,%s,%d,%.3f,hot-updater\n", name.UTF8String, i, 1000 * (end - start));
  };
#else
  const int warmup = 1, samples = 5;
  void (^control)(int) = nil;
#endif
  for (int i = 1 - warmup; i <= samples; i++) {
    @autoreleasepool {
      if (i == 1) plan[@"from"] = @1;
      if (control && !(i % 2)) control(i);
      double start = NSProcessInfo.processInfo.systemUptime;
      NSString *actual = NowPushApplyHermes(root, base, good, plan);
      double end = NSProcessInfo.processInfo.systemUptime;
      assert([actual isEqual:plan[@"target"]]);
      if (i > 0) printf("ios,%s,%d,%.3f,kivri\n", name.UTF8String, i, 1000 * (end - start));
      if (control && i % 2) control(i);
    }
  }

  NSString *output = [root stringByAppendingPathComponent:target];
  assert([NowPushEmbeddedHash([NSURL fileURLWithPath:output]) isEqual:plan[@"target"]]);
  NSDictionary *active = @{@"sequence": @2, @"bundleHash": plan[@"target"]};
  NSArray *hits = NowPushReuseBlocks(root, base, active, plan[@"chunks"]);
  assert([[NSSet setWithArray:hits] isEqual:[NSSet setWithArray:plan[@"chunks"]]]);

  NSMutableDictionary *bad = [plan mutableCopy];
  bad[@"from"] = @2;
  assert(!NowPushApplyHermes(root, base, good, bad));
  bad[@"from"] = @1;
  bad[@"hash"] = @"wrong";
  assert(!NowPushApplyHermes(root, base, good, bad));
  bad[@"hash"] = plan[@"hash"];
  bad[@"size"] = @(33 * 1024 * 1024);
  assert(!NowPushApplyHermes(root, base, good, bad));
  bad[@"size"] = plan[@"size"];
  bad[@"target"] = @"wrong";
  assert(!NowPushApplyHermes(root, base, good, bad));
  bad[@"target"] = plan[@"target"];
  NSMutableData *patch = [[NSMutableData alloc] initWithBase64EncodedString:plan[@"data"] options:0];
  patch.length -= 8;
  bad[@"data"] = [patch base64EncodedStringWithOptions:0];
  bad[@"hash"] = NowPushDigest(patch);
  assert(!NowPushApplyHermes(root, base, good, bad));
  assert([NowPushEmbeddedHash([NSURL fileURLWithPath:source]) isEqual:plan[@"base"]]);
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    assert(argc == 3);
    for (NSString *name in @[@"color", @"label", @"feature", @"translation", @"skipped", @"catalog"])
      @autoreleasepool {
        check(@(argv[1]), [@(argv[2]) stringByAppendingPathComponent:name], name);
      }
  }
  return 0;
}
