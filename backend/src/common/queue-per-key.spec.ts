import { QueuePerKey } from './queue-per-key.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('QueuePerKey', () => {
  it('runs tasks with the same key in order, one at a time', async () => {
    const queue = new QueuePerKey();
    const log: string[] = [];
    const task = (name: string, ms: number) => async () => {
      log.push(`${name} starts`);
      await pause(ms);
      log.push(`${name} ends`);
    };
    await Promise.all([queue.run('a', task('first', 20)), queue.run('a', task('second', 1))]);
    expect(log).toEqual(['first starts', 'first ends', 'second starts', 'second ends']);
  });

  it('does not make other keys wait', async () => {
    const queue = new QueuePerKey();
    const slow = queue.run('a', () => pause(50));
    expect(await queue.run('b', async () => 'done')).toBe('done');
    await slow;
  });

  it('carries on after a failure', async () => {
    const queue = new QueuePerKey();
    const failed = queue.run('a', () => Promise.reject(new Error('down')));
    const next = queue.run('a', async () => 'ok');
    await expect(failed).rejects.toThrow('down');
    expect(await next).toBe('ok');
  });
});
