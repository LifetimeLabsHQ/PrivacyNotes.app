// Credential Exchange (iOS 26) import capture. See PNCxpHook.h.
//
// `tao` declares its `AppDelegate` and `TaoSceneDelegate` classes at run time,
// after `+load`, and drops every user activity that is not a web link: a
// cold start delivers the import in the scene's connection options, a running
// app in `scene:continueUserActivity:` (or the app delegate's
// `application:continueUserActivity:restorationHandler:` without scenes). So
// once launching finishes, the three methods are swapped for wrappers that run
// `tao`'s own code first and then keep the token. `setDelegateClass:` is
// wrapped too, as a backup for a delegate class set later.
//
// The activity type and the userInfo key are Swift-only constants in the SDK,
// so their values are spelled here ("ASCredentialExchangeActivity", and the
// older "ASCredentialExchangeActivityType").
#import "PNCxpHook.h"

#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <os/lock.h>
#import <time.h>

static NSString *const PNCxpActivity = @"ASCredentialExchangeActivity";
static NSString *const PNCxpActivityType = @"ASCredentialExchangeActivityType";
static NSString *const PNCxpTokenKey = @"ASCredentialImportToken";
// A token nobody collected within five minutes is dropped.
static const uint64_t PNCxpTokenTtlNs = 5ull * 60ull * NSEC_PER_SEC;

// The single token slot. RAM only.
static os_unfair_lock gTokenLock = OS_UNFAIR_LOCK_INIT;
static NSString *gToken;
static uint64_t gTokenAt;

typedef void (*PNWillConnectIMP)(id, SEL, UIScene *, UISceneSession *, UISceneConnectionOptions *);
typedef void (*PNSceneContinueIMP)(id, SEL, UIScene *, NSUserActivity *);
typedef BOOL (*PNAppContinueIMP)(id, SEL, UIApplication *, NSUserActivity *, id);
typedef void (*PNSetDelegateClassIMP)(id, SEL, Class);

// What was hooked, and the original implementations.
static os_unfair_lock gHookLock = OS_UNFAIR_LOCK_INIT;
static Class gSceneClass;
static PNWillConnectIMP gOrigWillConnect;
static PNSceneContinueIMP gOrigSceneContinue;
static Class gAppClass;
static PNAppContinueIMP gOrigAppContinue;
static PNSetDelegateClassIMP gOrigSetDelegateClass;
static id gLaunchObserver;

static uint64_t pn_cxp_now(void) {
  // CLOCK_MONOTONIC keeps counting while the device sleeps.
  return clock_gettime_nsec_np(CLOCK_MONOTONIC);
}

#pragma mark - Token slot

static NSString *_Nullable pn_cxp_token_of(NSUserActivity *activity) {
  if (![activity isKindOfClass:[NSUserActivity class]]) return nil;
  NSString *type = activity.activityType;
  if (!([type isEqualToString:PNCxpActivity] || [type isEqualToString:PNCxpActivityType])) return nil;
  id raw = activity.userInfo[PNCxpTokenKey];
  NSUUID *uuid = nil;
  if ([raw isKindOfClass:[NSUUID class]]) {
    uuid = raw;
  } else if ([raw isKindOfClass:[NSString class]]) {
    uuid = [[NSUUID alloc] initWithUUIDString:raw];
  }
  return uuid.UUIDString;
}

/// Keeps the token of a Credential Exchange activity; NO for any other activity.
static BOOL pn_cxp_capture(NSUserActivity *activity) {
  NSString *token = pn_cxp_token_of(activity);
  if (token == nil) return NO;
  os_unfair_lock_lock(&gTokenLock);
  gToken = [token copy];
  gTokenAt = pn_cxp_now();
  os_unfair_lock_unlock(&gTokenLock);
  return YES;
}

/// The live token. Call with gTokenLock held.
static NSString *_Nullable pn_cxp_live_locked(void) {
  if (gToken != nil && pn_cxp_now() - gTokenAt > PNCxpTokenTtlNs) {
    gToken = nil;
    gTokenAt = 0;
  }
  return gToken;
}

NSString *_Nullable pn_cxp_peek_token(void) {
  os_unfair_lock_lock(&gTokenLock);
  NSString *token = pn_cxp_live_locked();
  os_unfair_lock_unlock(&gTokenLock);
  return token;
}

NSString *_Nullable pn_cxp_take_token(NSString *_Nullable expected) {
  os_unfair_lock_lock(&gTokenLock);
  NSString *token = pn_cxp_live_locked();
  if (token != nil && (expected == nil || [token caseInsensitiveCompare:expected] == NSOrderedSame)) {
    gToken = nil;
    gTokenAt = 0;
  } else {
    token = nil;
  }
  os_unfair_lock_unlock(&gTokenLock);
  return token;
}

void pn_cxp_clear_token(void) {
  os_unfair_lock_lock(&gTokenLock);
  gToken = nil;
  gTokenAt = 0;
  os_unfair_lock_unlock(&gTokenLock);
}

#pragma mark - iPad scenes

/// On iPad the system may open a new scene for the import. `tao` gives a scene
/// it did not ask for no window, so the app's own window scene comes to the
/// front and the empty one is closed, one main-queue turn after `tao` ran.
static void pn_cxp_settle_scene(UIScene *scene) {
  if (![UIApplication sharedApplication].supportsMultipleScenes) return;
  if (![scene isKindOfClass:[UIWindowScene class]]) return;
  __weak UIWindowScene *weakScene = (UIWindowScene *)scene;
  dispatch_async(dispatch_get_main_queue(), ^{
    UIWindowScene *secondary = weakScene;
    if (secondary == nil || secondary.windows.count > 0) return;
    UIApplication *app = [UIApplication sharedApplication];
    UIWindowScene *primary = nil;
    for (UIScene *candidate in app.connectedScenes) {
      if (candidate == secondary || ![candidate isKindOfClass:[UIWindowScene class]]) continue;
      if (((UIWindowScene *)candidate).windows.count > 0) {
        primary = (UIWindowScene *)candidate;
        break;
      }
    }
    if (primary == nil) return;
    [app requestSceneSessionActivation:primary.session userActivity:nil options:nil errorHandler:nil];
    [app requestSceneSessionDestruction:secondary.session options:nil errorHandler:nil];
  });
}

#pragma mark - Wrappers (the original implementation always runs first)

static void pn_cxp_will_connect(id self, SEL _cmd, UIScene *scene, UISceneSession *session,
                                UISceneConnectionOptions *options) {
  if (gOrigWillConnect != NULL) gOrigWillConnect(self, _cmd, scene, session, options);
  BOOL captured = NO;
  for (NSUserActivity *activity in options.userActivities) {
    if (pn_cxp_capture(activity)) captured = YES;
  }
  if (captured) pn_cxp_settle_scene(scene);
}

static void pn_cxp_scene_continue(id self, SEL _cmd, UIScene *scene, NSUserActivity *activity) {
  if (gOrigSceneContinue != NULL) gOrigSceneContinue(self, _cmd, scene, activity);
  if (pn_cxp_capture(activity)) pn_cxp_settle_scene(scene);
}

static BOOL pn_cxp_app_continue(id self, SEL _cmd, UIApplication *application, NSUserActivity *activity,
                                id restorationHandler) {
  BOOL handled = gOrigAppContinue != NULL ? gOrigAppContinue(self, _cmd, application, activity, restorationHandler) : NO;
  return pn_cxp_capture(activity) || handled;
}

#pragma mark - Hooking

/// Puts `replacement` in place of `sel` on `cls` and returns what was there.
/// An inherited method gets an override on `cls`, so the superclass and its
/// other subclasses stay untouched.
static IMP _Nullable pn_cxp_swap(Class cls, SEL sel, IMP replacement, const char *fallbackTypes) {
  Method method = class_getInstanceMethod(cls, sel);
  if (method == NULL) {
    class_addMethod(cls, sel, replacement, fallbackTypes);
    return NULL;
  }
  IMP original = method_getImplementation(method);
  if (class_addMethod(cls, sel, replacement, method_getTypeEncoding(method))) return original;
  return method_setImplementation(method, replacement);
}

static void pn_cxp_hook_scene_class(Class cls) {
  if (cls == Nil || ![cls instancesRespondToSelector:@selector(scene:willConnectToSession:options:)]) return;
  os_unfair_lock_lock(&gHookLock);
  if (gSceneClass == Nil) {
    gSceneClass = cls;
    gOrigWillConnect = (PNWillConnectIMP)pn_cxp_swap(
      cls, @selector(scene:willConnectToSession:options:), (IMP)pn_cxp_will_connect, "v@:@@@");
    gOrigSceneContinue = (PNSceneContinueIMP)pn_cxp_swap(
      cls, @selector(scene:continueUserActivity:), (IMP)pn_cxp_scene_continue, "v@:@@");
  }
  os_unfair_lock_unlock(&gHookLock);
}

static void pn_cxp_hook_app_class(Class cls) {
  if (cls == Nil) return;
  os_unfair_lock_lock(&gHookLock);
  if (gAppClass == Nil) {
    gAppClass = cls;
    gOrigAppContinue = (PNAppContinueIMP)pn_cxp_swap(
      cls, @selector(application:continueUserActivity:restorationHandler:), (IMP)pn_cxp_app_continue, "B@:@@@?");
  }
  os_unfair_lock_unlock(&gHookLock);
}

static void pn_cxp_set_delegate_class(id self, SEL _cmd, Class cls) {
  if (gOrigSetDelegateClass != NULL) gOrigSetDelegateClass(self, _cmd, cls);
  pn_cxp_hook_scene_class(cls);
}

/// Hooks `tao`'s delegate classes once they exist (they do not at `+load`).
static void pn_cxp_hook_known_classes(void) {
  pn_cxp_hook_scene_class(NSClassFromString(@"TaoSceneDelegate"));
  pn_cxp_hook_app_class(NSClassFromString(@"AppDelegate"));
}

void pn_cxp_install_hook(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    gOrigSetDelegateClass = (PNSetDelegateClassIMP)pn_cxp_swap(
      [UISceneConfiguration class], @selector(setDelegateClass:), (IMP)pn_cxp_set_delegate_class, "v@:#");
    gLaunchObserver = [[NSNotificationCenter defaultCenter]
      addObserverForName:UIApplicationDidFinishLaunchingNotification
                  object:nil
                   queue:nil
              usingBlock:^(__unused NSNotification *note) {
                pn_cxp_hook_known_classes();
              }];
  });
  pn_cxp_hook_known_classes();
}

@implementation PNCxpHook

+ (void)load {
  pn_cxp_install_hook();
}

@end
