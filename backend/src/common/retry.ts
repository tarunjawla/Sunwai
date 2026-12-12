/** Runs `call`, and once more after a short pause if it fails. The second failure is thrown. */
export async function retryOnce<T>(call: () => Promise<T>, pauseMs = 300): Promise<T> {
  try {
    return await call();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
    return call();
  }
}
