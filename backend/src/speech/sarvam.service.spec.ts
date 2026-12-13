import { describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { SarvamService } from './sarvam.service.js';

function service(heardAs: (language: string) => { transcript: string; languageCode: string | null }) {
  const sarvam = new SarvamService({ get: () => undefined } as unknown as ConfigService);
  const transcribe = vi
    .spyOn(sarvam, 'transcribe')
    .mockImplementation(async (_audio, _name, _mode, _keyterms, language = 'detect') => heardAs(language));
  return { sarvam, transcribe };
}
const audio = Buffer.from('audio');
const languagesAsked = (transcribe: ReturnType<typeof service>['transcribe']) => transcribe.mock.calls.map((call) => call[4]);

describe('SarvamService.hear', () => {
  it('listens for the language of the conversation when there is one', async () => {
    const { sarvam, transcribe } = service(() => ({ transcript: 'ಜಯನಗರ', languageCode: 'kn-IN' }));
    expect((await sarvam.hear(audio, 'a.wav', 'codemix', [], 'kn-IN')).transcript).toBe('ಜಯನಗರ');
    expect(languagesAsked(transcribe)).toEqual(['kn-IN']);
  });

  it('sends the request it always sent when no language is given, and keeps a language Sunwai speaks', async () => {
    const { sarvam, transcribe } = service(() => ({ transcript: 'எங்கள் தெரு', languageCode: 'ta-IN' }));
    expect((await sarvam.hear(audio, 'a.wav')).languageCode).toBe('ta-IN');
    expect(languagesAsked(transcribe)).toEqual([undefined]);
  });

  it('hears a recording again as Hindi when it was detected as a language Sunwai does not speak', async () => {
    const { sarvam, transcribe } = service((language) =>
      language === 'hi-IN' ? { transcript: 'पर अगर बस gift देना है', languageCode: 'hi-IN' } : { transcript: 'پر اگر بس gift دینا ہے', languageCode: 'ur-IN' },
    );
    expect((await sarvam.hear(audio, 'a.wav')).transcript).toBe('पर अगर बस gift देना है');
    expect(languagesAsked(transcribe)).toEqual([undefined, 'hi-IN']);
  });

  it('keeps what it has when no language comes back', async () => {
    const { sarvam, transcribe } = service(() => ({ transcript: '', languageCode: null }));
    await sarvam.hear(audio, 'a.wav');
    expect(transcribe).toHaveBeenCalledOnce();
  });
});
