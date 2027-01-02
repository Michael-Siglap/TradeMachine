# TradeMachine

TradeMachine estimates how likely a market is to fall sharply within a month, using only its past prices. It's a web app that you run on your own computer. Use it to learn, not to trade.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/app-dark.png">
  <img alt="The app's first screen. It puts the risk of a 5% fall in the S&amp;P 500 at 24%, which is not enough for a warning. Below that are charts of the price and the risk since 2011. A row at the top shows the risk in all eight markets." src="docs/app-light.png">
</picture>
</p>

For example, on December 31, 2026, it put the risk of the S&P 500 falling 5% or more within a month at 24%. In the years it had learned from, that happened 18% of the time. In every market, it gives a warning when the risk reaches 30%, unless you change that level. The app shows the reasons for each estimate, and how often sharp falls really followed its warnings.

It follows four share indexes (the S&P 500, Nasdaq-100, Russell 2000 and Nikkei 225), two companies (Apple and Nvidia), gold and Bitcoin. What counts as sharp is 5% to 15%, depending on how much each one usually moves. You can also look up most other stocks and markets on Yahoo Finance that have more than five years of prices.

## Does it work?

Not well enough to act on. This is how it did on past prices, up to December 2026:

- **Its warnings look like more than luck in two of the eight markets.** In the Nasdaq-100, a sharp fall followed 36% of the days with a warning and 20% of the other days. For gold it was 32% and 16%. In the other six, including the S&P 500, the difference could be luck.
- **Acting on them didn't pay.** In all eight, selling at every warning and buying back when it ended made less than just holding.
- **A simpler sign did better.** The size of last month's price swings told risky days from calm ones better than TradeMachine's model in seven of the eight.

The model was built while looking at these markets, so even these results flatter it. When it was later [tried on eight new ones](#tried-on-eight-new-markets), the risk it gave was on average 2.7 percentage points higher before sharp falls than before other days. That is a small difference, but unlikely to be luck. [How well it works](#how-well-it-works) has the details.

## What you can use it for

- **See where an estimate comes from.** The model is a simple one, a logistic regression, so the app can show exactly how much each price signal raised or lowered the risk.
- **See how to test predictions fairly.** Each one uses only what was known at the time. While the app runs, it also saves a new prediction every day, before anyone knows what will happen.
- **Try to build a better model in Python.** Further down you can read what has already failed, such as [learning from all markets together](#a-second-model-that-didnt-beat-it) and [adding the VIX](#the-vix-didnt-help-either), and [how to test yours](#if-you-try-another-model).

You need Python and Node.js to run it, but no account. It doesn't place trades, and nothing here is financial advice. The project is open source under the MIT License, and [contributions](#contributing) are welcome.

## Getting Started

### Prerequisites

- Python 3.11 or newer
- Node.js 22.12 or newer, for the web app
- Understanding of basic machine learning concepts
- Familiarity with financial markets

### Installation

1. Clone the repository:
   ```
   git clone https://github.com/Michael-Siglap/TradeMachine.git
   ```
2. Navigate to the project directory and create a virtual environment:
   ```
   python3 -m venv env
   ```
3. Activate the virtual environment:
   - On MacOS/Linux:
     ```
     source env/bin/activate
     ```
   - On Windows:
     ```
     env\Scripts\activate
     ```
4. Install the required dependencies:
   ```
   pip install -r requirements.txt
   ```

### Quick Start

1. Fetch historical market data. With no symbol, this gets the S&P 500:
   ```
   python scripts/fetch_data.py
   python scripts/fetch_data.py AAPL GC=F
   ```
2. Run the sample trading model:
   ```
   python scripts/sample_model.py
   ```
3. Build the web app once, then start it and open http://127.0.0.1:8000:
   ```
   cd web && npm install && npm run build && cd ..
   python scripts/serve.py
   ```

The page opens with today's risk in the S&P 500 and what that number means. Below it are the reasons, how often sharp falls really followed a warning, what acting on the warnings would have made, and all eight markets side by side.

While it runs, the app also saves the model's call each day and follows it with pretend money. The page calls this the live test. See [Paper Trading](#paper-trading).

## The Sample Model

The model estimates how likely a market is to fall sharply within the next month (21 trading days), and gives a warning when that risk reaches 30%. You can change that level in the app. What counts as sharp depends on how much the market usually moves: 5% for the S&P 500, 15% for Nvidia.

It is a logistic regression on eight signals taken from past prices. Each prediction splits exactly into one contribution per signal, so the app can show where every estimate came from.

### How it is tested

- It retrains once a month using only what was known at the time. A test rewrites all later prices and checks that no earlier prediction changes.
- Prices always start in January 2007, or later for a market that is younger. What counts as sharp comes from the first few years, so a start that moved with today's date would slowly change the model.
- To see what acting on the warnings would have made, $10,000 moves to cash on every warning and back when it ends. Each call is made after one day's close and traded at the next day's close.
- Each trade costs 0.05%. Cash in dollars earns the three-month US Treasury bill rate. Other cash, such as the yen for the Nikkei 225, earns nothing.
- The result is compared with always owning the same share of the market as the model did on average. Owning less makes both losses and gains smaller without any skill, so just holding isn't a fair comparison by itself.

### How well it works

**Its warnings say something in some markets.** Its risk estimates are slightly better than always quoting how often sharp falls usually happen: about 5% less error on the S&P 500, and better on seven of the eight markets. This is how often a sharp fall followed within a month, up to December 2026:

| | After a warning | On other days | Days with a warning | Could be luck? |
| --- | --- | --- | --- | --- |
| S&P 500 | 24% | 15% | 10% | Yes |
| Nasdaq-100 | 36% | 20% | 23% | Unlikely |
| Russell 2000 | 31% | 25% | 28% | Yes |
| Nikkei 225 | 25% | 24% | 37% | Yes |
| Apple | 12% | 13% | 2% | Yes |
| Nvidia | 18% | 11% | 3% | Yes |
| Gold | 32% | 16% | 11% | Unlikely |
| Bitcoin | 36% | 29% | 27% | Yes |

Warnings come in clusters, so there are far fewer separate cases than days. A gap counts as unlikely to be luck if it stays in at least 95% of resamples, which draw whole quarters, and if at least ten quarters had a warning and ten had a day without one. Even so, with eight markets to try, one could pass by chance. Most days with a fall ahead had no warning.

**Acting on them doesn't pay.** In all eight markets, moving to cash on every warning made less than always owning the same share. In seven of them it also missed the rebounds, and for gold the cost of trading was enough. It didn't lower the risk either: the worst drop was deeper in six of the eight.

| S&P 500, February 2011 to December 2026 | $10,000 became | Growth a year | Worst drop |
| --- | --- | --- | --- |
| In cash during warnings | $25,030 | 5.9% | -37% |
| Always 89% invested | $48,644 | 10.5% | -31% |
| Just holding | $55,558 | 11.4% | -34% |

Index prices leave out dividends, so holding one would have done better than this.

So treat a warning as a hint that the next month may be rough, not as a reason to sell.

An earlier version predicted whether prices would rise over the next week. It was no better than quoting the usual rate on any of the eight markets.

This is the baseline for the next model to beat. It is a learning project, not financial advice, and it does not place trades.

### A second model that didn't beat it

In January 2027 a second model was tried. It learned from all eight markets together instead of one at a time, and it used three signals instead of eight: how much prices had swung over the past week, month and six months. Its design was chosen using only data up to 2018, then tested once on the years after that.

| Less error than always quoting the usual rate, averaged over the eight markets | First model | Second model |
| --- | --- | --- |
| Up to 2018, used to choose the design | 4.6% | 9.1% |
| 2019 to 2026, the test | 0.9% | 0.0% |

It looked twice as good on the years used to choose it, and no better than the usual rate on the years that weren't, so it was not added.

Selling gradually as the risk rises, rather than all at once, didn't help either. It beat the first model's rule from 2019 to 2026, but only because it kept about 97% of the money in the market. Always owning that same share did slightly better.

### The VIX didn't help either

The VIX is the size of swing that options traders expect in the S&P 500 over the next month. In January 2027 it was added to the three swings above, as the first signal that doesn't come from a market's own prices. The design was chosen on 2011 to 2018, and the pass mark was written down before the test. The test used older years that no model here had been tried on.

| Less error than always quoting the usual rate, 1993 to 2006 | S&P 500 | Nasdaq-100 | Russell 2000 | Average |
| --- | --- | --- | --- | --- |
| First model | 5.6% | 11.2% | 4.8% | 7.2% |
| Three swings | 7.3% | 12.0% | 3.6% | 7.6% |
| Three swings and the VIX | 7.3% | 11.5% | 3.6% | 7.5% |

Adding the VIX made no real difference, so it was not added to the app. For the S&P 500, it mostly repeats what recent swings already show. For the other two, it says less about the next month than their own swings do. Run `python scripts/vix_test.py` to see the full result. The rules are at the top of that file.

The same test says something about the first model, which had never been tried on those years either:

- **Its risk estimates held up.** They beat the usual rate in all three markets.
- **Trading on them didn't clearly pay.** With interest paid on cash, it made 1.2 points a year more than always owning the same share of the market, with about half the worst drop. But that all came from the dot-com crash. Without April 2000 to September 2002 it made 3.5 points a year less.

What counted as a sharp fall was smaller in this test, 2% to 5%, because it is set from the calm years at the start.

### Tried on eight new markets

The model was built while looking at the app's eight markets, so its results there flatter it. In January 2027 it was tried once, unchanged, on eight markets this project had never used. The question was whether its risk was higher before sharp falls than before other days, and the rules were written down before anyone saw a result.

**It was.** On average its risk was 2.7 points higher before falls than before other days (2.2 on the app's own markets). That stayed above zero in all 10,000 resamples, and 95% was the pass mark.

| 2011 to 2026 | After a warning | On other days | Days with a warning | Told apart by the model | Told apart by last month's swing |
| --- | --- | --- | --- | --- | --- |
| FTSE 100 | 21% | 13% | 10% | 57% | 58% |
| DAX | 27% | 19% | 27% | 61% | 64% |
| Hang Seng | 32% | 28% | 48% | 54% | 58% |
| Sensex | 24% | 14% | 18% | 59% | 64% |
| Exxon Mobil | 33% | 26% | 54% | 54% | 60% |
| General Electric | 29% | 12% | 11% | 68% | 69% |
| Copper | 11% | 8% | 1% | 48% | 53% |
| Natural gas | 35% | 17% | 11% | 67% | 73% |

"After a warning" and "On other days" show how often a sharp fall followed within a month. "Told apart" is how often a day before a fall got a higher value than a day before none, where guessing gives 50%. Taken one at a time, only the gaps for General Electric and natural gas are unlikely to be luck, by the same rule as in the first table.

- **A simpler guess did better.** The typical daily swing over the last month told the days apart better than the model in all eight markets, and in seven of the app's own eight. So most of what the model knows is probably that rough months tend to follow rough months. A swing isn't a percentage, but it can be turned into one: in the VIX test above, three swings did about as well as this model.
- **Its percentages were only slightly better than the usual rate.** They had 3.2% less error on average (2.6% on the app's own markets), but more error for Exxon Mobil and copper. For copper its risk was no higher before falls than before other days.
- **Acting on the warnings still didn't pay.** In seven of the eight, moving to cash on every warning made less than always owning the same share. The exception was natural gas, whose prices jump between contracts in ways nobody could have earned.
- **It isn't final proof.** These markets went through the same crises as the app's. Only calls saved in advance can settle it.

Run `python scripts/new_markets_test.py` to see the full result. The rules are at the top of that file.

### If you try another model

Don't judge it on years and markets that have been seen: 2011 to 2026 for the eight built-in markets, 2011 to 2026 for the eight new ones above, and 1993 to 2006 for the three in the VIX test. Use other markets, or wait for new days. Compare it with last month's swing as well as with this model.

## Paper Trading

A backtest is easy to fool, because its author already knows what happened. Paper trading isn't: each day's call is saved before its outcome is known, and a pretend $10,000 per market follows the saved calls.

- **Saving calls:** the app does this by itself while `python scripts/serve.py` is running. Without it, run `python scripts/paper_trade.py` once a day, in the New York morning before the stock market opens. In the evening there, Yahoo hasn't finished gold's day yet, so every gold call would be a day late and wouldn't be counted.
- **Adding a market:** the eight built-in markets are always followed. Run `python scripts/paper_trade.py MSFT` to add another.
- **No hindsight:** a saved call is never changed, and it trades at the first close that hadn't happened yet when it was saved. Changing the model later doesn't change its record.
- **What followed:** the app counts how often a sharp fall followed a warning, and how often one followed the other days. A call counts once its month is over, and only if it was saved before any of that month had passed.
- **Missed days:** if nothing was running, there is no call for that day. The account keeps what it owned.
- **Settings:** it always moves to cash at 30% risk, whatever level is set in the app. Trades cost 0.05%, and cash earns interest as described [above](#how-it-is-tested).

The record is kept in `paper/`, one file per market. It can't be downloaded again like prices can, and git ignores it, so back it up if you care about it.

Be patient. Neighbouring days share most of their month, and markets tend to fall together, so a year of daily calls in all eight markets holds only about 30 separate results. Trying this out on past prices suggests that even a model as good as this one looked would need about ten years of calls for a better than even chance of showing that it isn't luck. One market alone would usually need longer. That is why the app counts and gives no verdict.

## Project Layout

| Path | What it does |
| --- | --- |
| `src/data.py` | Downloads prices from Yahoo Finance and saves them in `data/` |
| `src/features.py` | The eight signals |
| `src/model.py` | Trains the model and makes each day's prediction |
| `src/backtest.py` | Checks the warnings, and works out what acting on them would have made |
| `src/cash.py` | Works out the interest on money that is out of the market |
| `src/paper.py` | Saves each day's call and follows it with pretend money |
| `src/api.py` | Serves the results to the web app |
| `web/` | The web app (React and TypeScript) |
| `tests/` | Python tests |
| `web/tests/` | Browser tests |

### Development

Run the Python tests from the project folder:

```
pip install -r requirements-dev.txt
python -m pytest
```

The browser tests build the web app, open it in Chromium and use it the way a person would. They need the Python packages above, so keep your virtual environment active:

```
cd web
npm install
npx playwright install chromium
npm test
```

The `playwright install` step is only needed the first time and after Playwright is updated. If Python isn't called `python` on your computer, set `PYTHON` to its full path.

Both sets of tests use made-up prices, so neither needs Yahoo Finance. GitHub runs both on every pull request.

To work on the web app with live reloading, run `python scripts/serve.py` in one terminal and `npm run dev` inside `web/` in another.

## Contributing

We warmly welcome contributions from the community. Whether you're fixing bugs, adding new features, improving documentation, or suggesting new models, your input is valuable. Please see [CONTRIBUTING.md](CONTRIBUTING.md) for more details on how to submit contributions.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgements

- Contributors and community members who have offered insights, code contributions, and valuable feedback.
