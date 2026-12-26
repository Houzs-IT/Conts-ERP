import type { NavigateOptions, To } from "react-router";

declare module "react-router" {
  /** Under a BrowserRouter a page change has nothing to wait for (React Router's own advice for this router). */
  interface NavigateFunction {
    (to: To, options?: NavigateOptions): void;
    (delta: number): void;
  }
}
