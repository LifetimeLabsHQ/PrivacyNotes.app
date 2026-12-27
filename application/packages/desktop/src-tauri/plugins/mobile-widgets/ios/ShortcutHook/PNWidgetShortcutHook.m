#import "PNWidgetShortcutHook.h"
#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <time.h>

typedef void (*ConnectIMP)(id, SEL, UIScene *, UISceneSession *, UISceneConnectionOptions *);
typedef void (*ShortcutIMP)(id, SEL, UIWindowScene *, UIApplicationShortcutItem *, void (^)(BOOL));
typedef void (*DelegateIMP)(id, SEL, Class);
static ConnectIMP originalConnect;
static ShortcutIMP originalShortcut;
static DelegateIMP originalDelegate;
static NSNotification *coldAction;

static BOOL capture(UIApplicationShortcutItem *item) {
    if (![@[@"note", @"task", @"journal", @"voice"] containsObject:item.type]) return NO;
    [NSNotificationCenter.defaultCenter postNotificationName:@"PNWidgetShortcutHook"
                                                     object:nil userInfo:@{@"kind": item.type}];
    return YES;
}

static void connectScene(id self, SEL cmd, UIScene *scene, UISceneSession *session, UISceneConnectionOptions *options) {
    if (originalConnect) originalConnect(self, cmd, scene, session, options);
    if (options.shortcutItem) capture(options.shortcutItem);
}

static void performShortcut(id self, SEL cmd, UIWindowScene *scene, UIApplicationShortcutItem *item,
                            void (^completion)(BOOL)) {
    if (originalShortcut) {
        originalShortcut(self, cmd, scene, item, ^(BOOL handled) {
            completion(capture(item) || handled);
        });
    } else {
        completion(capture(item));
    }
}

// Override inherited methods locally so other scene delegates keep their IMPs.
static IMP wrap(Class cls, SEL selector, IMP replacement, const char *types) {
    Method method = class_getInstanceMethod(cls, selector);
    if (class_addMethod(cls, selector, replacement, method ? method_getTypeEncoding(method) : types)) {
        return method ? method_getImplementation(method) : NULL;
    }
    return method_setImplementation(method, replacement);
}

static void hookScene(Class cls) {
    if (!cls || ![NSStringFromClass(cls) isEqualToString:@"TaoSceneDelegate"]) return;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        originalConnect = (ConnectIMP)wrap(cls, @selector(scene:willConnectToSession:options:),
                                           (IMP)connectScene, "v@:@@@");
        originalShortcut = (ShortcutIMP)wrap(cls, @selector(windowScene:performActionForShortcutItem:completionHandler:),
                                             (IMP)performShortcut, "v@:@@@?");
    });
}

static void setDelegate(id self, SEL cmd, Class cls) {
    originalDelegate(self, cmd, cls);
    hookScene(cls);
}

@implementation PNWidgetShortcutHook

+ (void)load {
    // tao registers its scene class after +load. Chain with the credential exchange hook.
    originalDelegate = (DelegateIMP)wrap(UISceneConfiguration.class, @selector(setDelegateClass:),
                                         (IMP)setDelegate, "v@:#");
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil queue:nil
                    usingBlock:^(__unused NSNotification *note) { hookScene(NSClassFromString(@"TaoSceneDelegate")); }];
    for (NSString *name in @[@"OpenPrivacyNotesIntent", @"PNWidgetShortcutHook"]) {
        [center addObserver:self selector:@selector(remember:) name:name object:nil];
    }
}

+ (void)remember:(NSNotification *)notification {
    NSMutableDictionary *info = [notification.userInfo mutableCopy];
    info[@"receivedAt"] = @(clock_gettime_nsec_np(CLOCK_MONOTONIC));
    coldAction = [NSNotification notificationWithName:notification.name object:nil userInfo:info];
}

+ (NSNotification *)takeColdAction {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    NSNotification *action = coldAction;
    coldAction = nil;
    return action;
}

@end
