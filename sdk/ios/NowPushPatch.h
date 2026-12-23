#import <Foundation/Foundation.h>

NSString *NowPushDigest(NSData *data);
NSString *NowPushEmbeddedHash(NSURL *bundle);
NSString *NowPushApplyHermes(NSString *root, NSURL *embedded, NSDictionary *good, NSDictionary *plan);
NSArray *NowPushReuseBlocks(NSString *root, NSURL *embedded, NSDictionary *good, NSArray *items);
