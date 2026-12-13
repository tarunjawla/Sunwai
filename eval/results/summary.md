# Speech-to-text results

60 clips, 360 transcriptions. Lower is better.

- **Sound error** is the main number: it compares how words sound, so Latin vs
  Devanagari spelling and digits vs number words are not counted as mistakes.
- WER/CER are the strict textbook scores, kept for reference.

| Test set | Config | Clips | Sound error | WER | CER | Avg latency (s) | Failed |
|---|---|---|---|---|---|---|---|
| hinglish | saaras:v3 / transcribe | 20 | **26.1%** | 58.1% | 56.3% | 1.06 | 0 |
| hinglish | saaras:v4 / codemix | 20 | **21.6%** | 42.0% | 27.5% | 0.54 | 0 |
| hinglish | saaras:v4 / codemix+kt | 20 | **23.2%** | 41.3% | 28.1% | 3.02 | 0 |
| hinglish | saaras:v4 / transcribe | 20 | **25.5%** | 58.4% | 56.1% | 0.91 | 0 |
| hinglish+noise | saaras:v4 / codemix | 20 | **24.3%** | 46.3% | 30.3% | 0.67 | 0 |
| hinglish+noise | saaras:v4 / codemix+kt | 20 | **23.2%** | 40.5% | 27.9% | 1.03 | 0 |
| hinglish+noise | saaras:v4 / transcribe | 20 | **26.8%** | 60.2% | 57.2% | 1.05 | 0 |
| kathbath | saaras:v3 / transcribe | 20 | **1.4%** | 8.7% | 2.5% | 1.51 | 0 |
| kathbath | saaras:v4 / codemix | 20 | **2.3%** | 13.0% | 14.0% | 0.51 | 0 |
| kathbath | saaras:v4 / codemix+kt | 20 | **3.2%** | 14.3% | 14.9% | 1.13 | 0 |
| kathbath | saaras:v4 / transcribe | 20 | **1.0%** | 7.4% | 2.0% | 0.89 | 0 |
| lahaja | saaras:v3 / transcribe | 20 | **18.6%** | 32.1% | 29.9% | 1.94 | 0 |
| lahaja | saaras:v4 / codemix | 20 | **16.1%** | 39.8% | 40.4% | 0.50 | 0 |
| lahaja | saaras:v4 / codemix+kt | 20 | **30.2%** | 50.3% | 53.3% | 1.63 | 0 |
| lahaja | saaras:v4 / transcribe | 20 | **29.0%** | 41.6% | 39.9% | 1.35 | 0 |
| lahaja+noise | saaras:v4 / codemix | 20 | **18.6%** | 36.3% | 41.6% | 0.51 | 0 |
| lahaja+noise | saaras:v4 / codemix+kt | 20 | **27.1%** | 46.8% | 51.5% | 1.74 | 0 |
| lahaja+noise | saaras:v4 / transcribe | 20 | **24.7%** | 36.6% | 35.2% | 0.95 | 0 |
