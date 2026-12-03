import { navigateBackSafely } from '../utils/navigation';

describe('navigateBackSafely', () => {
  it('calls router.back() when router.canGoBack() is true', () => {
    const router = {
      canGoBack: jest.fn(() => true),
      back: jest.fn(),
      replace: jest.fn(),
    };

    navigateBackSafely(router);

    expect(router.canGoBack).toHaveBeenCalledTimes(1);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('calls router.replace with default settings fallback when router.canGoBack() is false', () => {
    const router = {
      canGoBack: jest.fn(() => false),
      back: jest.fn(),
      replace: jest.fn(),
    };

    navigateBackSafely(router);

    expect(router.canGoBack).toHaveBeenCalledTimes(1);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)/settings');
  });

  it('uses custom fallback route when router.canGoBack() is false', () => {
    const router = {
      canGoBack: jest.fn(() => false),
      back: jest.fn(),
      replace: jest.fn(),
    };

    navigateBackSafely(router, '/(tabs)');

    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
  });

  it('falls back to router.back() when minimal test mock omits canGoBack', () => {
    const router = {
      back: jest.fn(),
    };

    navigateBackSafely(router);

    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

