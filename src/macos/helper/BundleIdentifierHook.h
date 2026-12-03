#import <Foundation/Foundation.h>

/// Swizzles -[NSBundle bundleIdentifier] so the main bundle reports `fakeBundleID`.
/// Legacy NSUserNotificationCenter uses that identifier for notification attribution.
BOOL InstallFakeBundleIdentifierHook(NSString * _Nonnull fakeBundleID);
