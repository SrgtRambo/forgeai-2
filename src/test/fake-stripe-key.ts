// Fake Stripe keys for tests. The value is Stripe's own documentation
// example (4eC39HqLyjWDarjtT1zdp7dc) — public, never a real secret —
// but secret scanners match the sk_test_… / sk_live_… shape, so the
// full literal is never written out here: the prefix and the suffix
// are joined at runtime, and no single string in the repo matches
// the key shape. Tests that assert a key never leaks into a built
// site check for the "sk_test_" prefix, which is untouched.
const EXAMPLE_SUFFIX = "4eC39HqLyjWDarjtT1zdp7dc";

/** A fake test-mode key, shaped like a real one. */
export const fakeTestKey = () => `sk_test_${EXAMPLE_SUFFIX}`;

/** A fake live-mode key, for the "live keys are refused" tests. */
export const fakeLiveKey = () => `sk_live_${EXAMPLE_SUFFIX}`;
