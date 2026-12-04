"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="wrap standalone">
      <div>
        <h1 className="pressed">This page didn't load.</h1>
        <p>
          Something went wrong on our side while building it. No money moves from this page, so nothing was
          lost.
        </p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          Try again
        </button>
      </div>
    </div>
  );
}
