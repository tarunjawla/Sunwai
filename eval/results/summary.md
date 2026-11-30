# Speech-to-text results

60 clips, 260 transcriptions. Lower is better.

- **Sound error** is the main number: it compares how words sound, so Latin vs
  Devanagari spelling and digits vs number words are not counted as mistakes.
- WER/CER are the strict textbook scores, kept for reference.

| Test set | Config | Clips | Sound error | WER | CER | Avg latency (s) | Failed |
|---|---|---|---|---|---|---|---|
| hinglish | saaras:v3 / transcribe | 20 | **26.1%** | 58.1% | 56.3% | 0.64 | 0 |
| hinglish | saaras:v4 / codemix | 20 | **21.6%** | 42.0% | 27.5% | 0.54 | 0 |
| hinglish | saaras:v4 / transcribe | 20 | **26.6%** | 62.1% | 56.2% | 0.56 | 0 |
| hinglish+noise | saaras:v4 / codemix | 20 | **24.3%** | 46.3% | 30.3% | 0.67 | 0 |
| hinglish+noise | saaras:v4 / transcribe | 20 | **25.7%** | 65.8% | 60.0% | 0.56 | 0 |
| kathbath | saaras:v3 / transcribe | 20 | **1.4%** | 8.7% | 2.5% | 0.50 | 0 |
| kathbath | saaras:v4 / codemix | 20 | **2.3%** | 13.0% | 14.0% | 0.51 | 0 |
| kathbath | saaras:v4 / transcribe | 20 | **1.1%** | 7.5% | 2.0% | 0.54 | 0 |
| lahaja | saaras:v3 / transcribe | 20 | **18.6%** | 32.1% | 29.9% | 0.55 | 0 |
| lahaja | saaras:v4 / codemix | 20 | **16.1%** | 39.8% | 40.4% | 0.50 | 0 |
| lahaja | saaras:v4 / transcribe | 20 | **23.9%** | 46.5% | 44.5% | 0.45 | 0 |
| lahaja+noise | saaras:v4 / codemix | 20 | **18.6%** | 36.3% | 41.6% | 0.51 | 0 |
| lahaja+noise | saaras:v4 / transcribe | 20 | **18.8%** | 33.7% | 30.8% | 0.57 | 0 |
