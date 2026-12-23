"use client";
// Frozen production error component from 5bba7a4607e3, retained to reproduce the regression.
export default function ExploreError({ unstable_retry }: { unstable_retry: () => void }) {
  return <section role="alert"><h1>Explore could not be loaded</h1>
    <p>Check your connection and try again. Your content may still be available.</p>
    <button onClick={unstable_retry} type="button">Try again</button></section>;
}
