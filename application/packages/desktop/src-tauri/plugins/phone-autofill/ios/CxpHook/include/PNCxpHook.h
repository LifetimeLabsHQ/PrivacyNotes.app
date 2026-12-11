// Credential Exchange (iOS 26) import capture for the main app.
//
// iOS hands an import to the app as an `NSUserActivity` whose userInfo holds
// a one-use token. `tao` forwards only web-link activities, so this hook reads
// the activity itself and keeps the token in memory until the notes view
// polls for it (`fill_cxp_pending_import`). The token never touches disk.
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Installs the capture once; every later call only hooks a delegate class
/// that exists by then. Called from `+load` and from the plugin's init.
void pn_cxp_install_hook(void);

/// The pending import token (an upper-case UUID string), or nil when there is
/// none or it is older than five minutes. Leaves the token in place.
NSString *_Nullable pn_cxp_peek_token(void);

/// Takes the pending token: returns it and empties the slot, in one step.
/// With `expected`, takes it only when it is that token (any letter case).
NSString *_Nullable pn_cxp_take_token(NSString *_Nullable expected);

/// Empties the slot.
void pn_cxp_clear_token(void);

/// Carries `+load`, so the capture is in place before `UIApplicationMain`.
@interface PNCxpHook : NSObject
@end

NS_ASSUME_NONNULL_END
