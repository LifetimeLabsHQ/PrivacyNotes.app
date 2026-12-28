// Keep vault data, device settings and extension files out of phone backups.
// Recheck on activation because WebKit creates its folder after the first pass.
// Library/Caches and tmp are already excluded by iOS.
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

@interface PNBackupExclusion : NSObject
@end

@implementation PNBackupExclusion

+ (void)load {
  @autoreleasepool {
    [self markFolders];
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidBecomeActiveNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock:^(__unused NSNotification *note) {
                                                  [PNBackupExclusion markFolders];
                                                }];
  }
}

+ (void)markFolders {
  NSFileManager *fm = NSFileManager.defaultManager;
  NSMutableArray<NSURL *> *folders = [NSMutableArray array];
  NSURL *library = [fm URLsForDirectory:NSLibraryDirectory inDomains:NSUserDomainMask].firstObject;
  if (library) {
    [folders addObject:[library URLByAppendingPathComponent:@"WebKit" isDirectory:YES]];
    [folders addObject:[library URLByAppendingPathComponent:@"Application Support" isDirectory:YES]];
  }
  NSURL *group = [fm containerURLForSecurityApplicationGroupIdentifier:@"group.app.privacynotes"];
  if (group) {
    [folders addObject:[group URLByAppendingPathComponent:@"ShareInbox" isDirectory:YES]];
    [folders addObject:[group URLByAppendingPathComponent:@"ShareMeta" isDirectory:YES]];
    [folders addObject:[group URLByAppendingPathComponent:@"VaultFill" isDirectory:YES]];
    [folders addObject:[group URLByAppendingPathComponent:@"VaultInbox" isDirectory:YES]];
    [folders addObject:[group URLByAppendingPathComponent:@"WidgetMeta" isDirectory:YES]];
    [folders addObject:[group URLByAppendingPathComponent:@"WidgetOutbox" isDirectory:YES]];
  }

  for (NSURL *folder in folders) {
    if (![fm fileExistsAtPath:folder.path]) continue;
    NSError *error = nil;
    if (![folder setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:&error]) {
      NSLog(@"backup exclusion failed for %@: %@", folder.lastPathComponent, error.localizedDescription);
    }
  }
}

@end
