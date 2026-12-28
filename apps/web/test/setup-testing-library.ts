import { configure } from "@testing-library/react";

/**
 * How long `waitFor` and the `findBy` queries wait for the page to reach what a test expects. Testing Library's
 * default of one second is measured in wall-clock time, and the CI runner runs the whole web suite on few CPUs next
 * to the CPU-bound speed tests: there a depot editor test that takes 120 ms here takes over 1,000 ms, and a step that
 * needs a few hundred milliseconds of rendering can miss the one-second mark although nothing is wrong. Ten seconds
 * keeps every expectation as it is and still ends a test that never gets there well within `testTimeout` (20 s).
 */
configure({ asyncUtilTimeout: 10_000 });
