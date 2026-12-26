import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// Default async timeout (findBy*/waitFor) is 1000ms, tuned for a fast local
// dev machine. CI runners render antd's heavier components (Table,
// Dropdown) measurably slower, so a generous margin here avoids flaky
// timeouts for tests that drive multi-step interactions.
configure({ asyncUtilTimeout: 5000 });
