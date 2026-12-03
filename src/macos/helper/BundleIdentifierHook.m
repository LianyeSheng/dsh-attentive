#import "BundleIdentifierHook.h"
#import <objc/runtime.h>

static NSString *_fakeBundleIdentifier = nil;

@implementation NSBundle (FakeBundleIdentifier)

- (NSString *)dshAttentiveBundleIdentifier {
    if (self == [NSBundle mainBundle]) {
        return _fakeBundleIdentifier ?: @"com.apple.ScriptEditor2";
    }
    return [self dshAttentiveBundleIdentifier];
}

@end

BOOL InstallFakeBundleIdentifierHook(NSString * _Nonnull fakeBundleID) {
    Class cls = objc_getClass("NSBundle");
    if (cls == nil) return NO;
    _fakeBundleIdentifier = [fakeBundleID copy];
    Method original = class_getInstanceMethod(cls, @selector(bundleIdentifier));
    Method replacement = class_getInstanceMethod(cls, @selector(dshAttentiveBundleIdentifier));
    if (original == NULL || replacement == NULL) return NO;
    method_exchangeImplementations(original, replacement);
    return YES;
}
