#import <Foundation/Foundation.h>
@interface NowPush : NSObject
+ (NSURL *_Nullable)bundleURL:(NSString *_Nonnull)runtime;
/// Boot the confirmed bundle even on a silent wake. The visible app calls
/// launch() before rendering to select a staged update and reload React once.
+ (NSURL *_Nullable)prepareBundleURL:(NSString *_Nonnull)runtime;
@end
