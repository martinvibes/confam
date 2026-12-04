import type { Metadata } from "next";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="wrap standalone">
      <div>
        <h1 className="pressed">Nothing at this address.</h1>
        <p>The page you asked for isn't here. It may have moved, or the link may be mistyped.</p>
        <a className="btn btn-primary" href="/">
          Go to the home page
        </a>
      </div>
    </div>
  );
}
