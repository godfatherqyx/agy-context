# Model Pricing & Window Mapping

`agy-context` estimates per-step and per-session API costs locally from actual token usage and the built-in catalog in [`src/shared/pricing.ts`](../src/shared/pricing.ts). Estimates serve as a quick engineering reference rather than an official provider billing invoice.

---

## Built-in Rate & Context Window Catalog

Each step resolves a `ModelPriceRate` using `lookupModelRate(model, provider)` against ordered regex rules (all rates in **USD per 1M tokens**):

| Model Match | Cache Hit (`hit`) | Uncached Input (`miss`) | Cache Write (`write`) | Output (`out`) | Context Window | Max Output |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `gemini.*4.*neon` / `gemini-4` / `neon` | \$0.31 | \$1.25 | \$1.56 | \$10.00 | 1,048,576 | 65,536 |
| `gemini.*pro` | \$0.31 | \$1.25 | \$1.56 | \$10.00 | 1,048,576 | 65,536 |
| `gemini.*flash-lite` | \$0.025 | \$0.10 | \$0.125 | \$0.40 | 1,048,576 | 65,536 |
| `gemini.*flash` | \$0.075 | \$0.30 | \$0.375 | \$2.50 | 1,048,576 | 65,536 |
| `deepseek-v4` / `deepseek.*reasoner` / `deepseek-r1` | \$0.07 | \$0.28 | \$0.28 | \$0.42 | 1,000,000 | 64,000 |
| `deepseek*` (other DeepSeek models / provider fallback) | \$0.07 | \$0.28 | \$0.28 | \$0.42 | 128,000 | 32,768 |
| `claude.*opus` | \$1.50 | \$15.00 | \$18.75 | \$75.00 | 200,000 | 32,000 |
| `claude.*sonnet` | \$0.30 | \$3.00 | \$3.75 | \$15.00 | 200,000 | 64,000 |
| `claude.*haiku` | \$0.08 | \$0.80 | \$1.00 | \$4.00 | 200,000 | 16,384 |
| `qwen.*max` / `qwen4` | \$0.12 | \$0.40 | \$0.40 | \$1.20 | 256,000 | 32,768 |
| `qwen*` | \$0.05 | \$0.15 | \$0.15 | \$0.60 | 128,000 | 16,384 |
| `glm*` | \$0.10 | \$0.30 | \$0.30 | \$1.00 | 200,000 | 32,768 |
| `gpt*` | \$0.50 | \$2.00 | \$2.00 | \$8.00 | 256,000 | 32,768 |
| `hy4flash*` | \$0.03 | \$0.10 | \$0.10 | \$0.40 | 256,000 | 32,768 |
| Fallback default (`DEFAULT_RATE`) | \$0.15 | \$0.60 | \$0.75 | \$3.00 | 200,000 | 32,768 |

---

## Step Cost Formula & DeepSeek Peak / Off-Peak Pricing

For every billed step with `usage = { uncached, cacheRead, cacheWrite, output }`:

```text
costUsd = (
  cacheRead  * rate.hit +
  uncached   * rate.miss +
  cacheWrite * rate.write +
  output     * rate.out
) * peakFactor / 1_000_000
```

- **DeepSeek Peak Multiplier (`peakFactor`)**: When `isDeepSeekProvider(provider, model)` matches (`provider === 'deepseek'` or `model` contains `deepseek` with an empty provider) and `isBeijingPeak(timeMs)` is true, `peakFactor = 2`; otherwise `1`.
- **Beijing Peak Window Definition (`UTC+8`)**: Monday through Friday (excluding weekends), **09:00–12:00** and **14:00–18:00** Asia/Shanghai time. All other hours and all weekends use `1×` off-peak pricing.
- **Currency Conversion**: Toggleable between **CNY (`¥`)** and **USD (`$`)** via Settings or `UserPreferences`. CNY conversion uses `1 CNY = 0.15 USD` (`USD_PER_CNY = 0.15`).

---

## Boundaries & Limitations

- Statutory public holidays are not modeled in `isBeijingPeak()`, so weekday holiday steps inside 09:00–12:00 / 14:00–18:00 UTC+8 are calculated at `2×`.
- Context category bars use fixed character-density heuristics (`~4 chars/token`) when per-category tokenizer counts are absent in raw logs; when provider totals (`actualInputTokens`, `actualCacheReadTokens`, `actualOutputTokens`) exist, the Timeline detail panel and Token card display provider-exact billed figures alongside category estimates.
- Inspired by [`bowenliang123/dsh-context`](https://github.com/bowenliang123/dsh-context)'s transparent cost reporting rules.
