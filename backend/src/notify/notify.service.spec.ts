import { NotifyService } from './notify.service.js';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status });
const sent = () => reply(200, { return: true, message: ['SMS sent'] });
const service = new NotifyService({ get: (k: string) => k.startsWith('FAST2SMS') && 'key', getOrThrow: () => 'key' } as never);
const send = () => service.send('9876543210', 'hello');

describe('NotifyService', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterAll(() => vi.unstubAllGlobals());

  it('tries again when the SMS service cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(sent());
    expect(await send()).toMatchObject({ channel: 'sms', ok: true });
  });

  it('reports a failure instead of throwing when it stays unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    expect(await send()).toMatchObject({ channel: 'sms', ok: false, detail: 'Could not connect' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not risk a second SMS after a timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'));
    expect(await send()).toMatchObject({ ok: false, detail: 'No answer in time' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('does not repeat an SMS the service refused', async () => {
    fetchMock.mockResolvedValue(reply(400, { return: false, message: 'Low balance' }));
    expect(await send()).toEqual({ channel: 'sms', ok: false, detail: '"Low balance"' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
