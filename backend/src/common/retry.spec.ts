import { retryOnce } from './retry.js';

describe('retryOnce', () => {
  it('tries again after one failure', async () => {
    const call = vi.fn().mockRejectedValueOnce(new Error('blip')).mockResolvedValue('ok');
    expect(await retryOnce(call, 0)).toBe('ok');
    expect(call).toHaveBeenCalledTimes(2);
  });
  it('gives up after the second failure', async () => {
    const call = vi.fn().mockRejectedValue(new Error('down'));
    await expect(retryOnce(call, 0)).rejects.toThrow('down');
    expect(call).toHaveBeenCalledTimes(2);
  });
});
