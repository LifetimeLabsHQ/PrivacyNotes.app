#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface PNWidgetShortcutHook : NSObject
+ (nullable NSNotification *)takeColdAction;
@end

NS_ASSUME_NONNULL_END
