# How voice works, and how to teach it a new word

## From speech to a bill line

```
"हाफ लीटर दूध, दो मैगी … डन"
   │  Chrome speech-to-text (hi-IN or en-IN)            apps/web/src/voice.ts
   ▼
the mic every tab shares                                apps/web/src/ShopMic.tsx (useMic)
   ▼
list mode: phrases wait on screen until "done"          apps/web/src/screens/billing/Billing.tsx (handleVoice)
   ▼
normalise():  Devanagari → Latin, spellings → one form  packages/core/src/normalize.ts
   "half l doodh do maigee"
   ▼
parseCommand(): intent + item phrases                   packages/core/src/parser.ts
   ADD_TO_BILL [ {doodh, 0.5 l}, {maigee, 2} ]
   ▼
matchItem(): phrase → catalogue item (aliases, fuzzy)   packages/core/src/match.ts
   ▼
AI, if switched on: reads the same list; the rules above check it    apps/server/src/routes/ai.ts
   same reading → added · different → check sheet · no answer → rules alone
   ▼
resolveQty(): spoken unit → item's unit, in thousandths packages/core/src/resolve.ts
   Doodh 500 (= 0.5 L), Maggi 2000 (= 2 pcs)
```

Nothing is guessed silently when it matters:
- An item name that fits several items shows a "kaun sa?" card. The choice is saved as a new alias, so next time it is understood.
- A big number with no unit on a kg / litre item ("500 doodh") asks "500 L, sahi hai?", because it almost always means 500 ml.
- Very large quantities, big discounts and price changes ask for confirmation.

## Spoken words the shopkeeper should know

| Say | Does |
|---|---|
| `do kilo atta, ek maggi, half litre doodh` | Adds items (pause anywhere; nothing is added until "done") |
| `done` · `डन` · `list done` | Adds the waiting list and opens payment |
| `likh lo` · `add karo` | Adds the waiting list, no payment yet |
| `QR se payment karunga` · `UPI se dunga` · `cash dunga` | Adds the waiting list and opens payment in that mode |
| `galat` · `cancel` | Throws away the waiting list |
| `total` · `kitna hua` | Says the total |
| `bas` · `ho gaya` · `complete karo` | Adds the waiting list and goes to payment |
| `haan` / `nahi` | Answers a confirmation card |
| `Sharma ji ke khaate mein` | Bill on udhaar to that customer |
| `Sharma ji ne 500 diye` | Khata payment received |
| `atta kitna bacha` · `cheeni ka stock` | Stock check |
| `10 kilo cheeni aayi` · `stock mein 10 kilo cheeni jodo` | Goods in |
| `cheeni ki ginti 20 kilo` · `doodh khatam ho gaya` | Sets the stock to the counted amount (asks first) |
| `do ande toot gaye aur ek bread kharab` | Takes damaged goods out of stock (asks first) |
| `cheeni ka stock 5 kilo kam karo` | Takes stock out without a reason (asks first; never below zero) |
| `cheeni ki low limit 5 kilo karo` · `cheeni 5 kilo se kam ho to batana` | Sets the low-stock level |
| `cheeni ka kharid daam 40 karo` · `... 300 ki peti` | Sets the purchase price |
| `cheeni ka naam desi khand rakho` · `maggi item hatao` | Renames an item · removes it from the item list (asks first) |
| `doodh ka rate kitna hai` · `kya khatam hai` · `kya nahi bika` · `stock ki keemat` | Answers questions |
| `naya customer Ramesh` · `Sharma ji ka khata kholo` · `kiska udhaar sabse zyada hai` | Khata |
| `Gupta traders ko 5000 diye` · `Gupta traders ko kitna dena hai` | Wholesalers. A payment settles their oldest saved bill first |
| `stock kholo` · `khata dikhao` · `bill par jao` | Opens a screen |
| `aaj kitna bika` | Today's sales |
| `atta mein kitna munafa hai` · `maggi ka margin kya hai` | Profit on one item at today's prices (needs `cost.view`) |
| `atta ka rate kya rakhun` · `maggi kitne ka bechun` | What to charge: purchase price + the shop's margin. It never lowers a price that already earns more |
| `sabse zyada munafa kis mein hai` | The items that earned most in the period |
| `din ke hisaab se dikhao` · `hafte ke hisaab se` · `monthly report` | Day-by-day, week-by-week or month-by-month: sales, profit, and each against the one before. `is hafte kitna bika` still means that one week's total |
| `kiska kharid daam nahi likha hai` | The items whose purchase price is still missing |

List mode can be switched off on the billing screen; then every phrase is added as soon as it is heard.

### One mic, on all six tabs

Every tab listens. The button, the typed box, the live words and the replies are one component —
`useMic` + `MicRow` in `apps/web/src/ShopMic.tsx` — and only one mic is ever on, because leaving a screen
stops the one it owned. Behind it sit three handlers, because the same sentence should mean the right thing
for the screen the shopkeeper is looking at:

| Tab | Handler | What it adds |
|---|---|---|
| Bill | `screens/billing/Billing.tsx` | List mode: phrases wait until `done`, then the bill and payment |
| Stock | `screens/StockVoice.tsx` | `cheeni 20 kilo` is a **count**: amounts collect until `done`, then one sheet to check and save |
| Saman · Khata · Hisaab · More | `ShopMic.tsx` | Everything else, straight away. A bill sentence is not guessed at — it says which screen to go to |

The rules for the sentences that are not about the bill live in `manage.ts` (`parseStockCommand` for the Stock
tab, where goods are never put on a bill); what they *do* lives in `apps/web/src/shop-commands.ts`, shared by
all three. So `cheeni ka kharid daam 40 karo` works on the Hisaab tab exactly as it does on Stock, and a change
saved by voice refreshes the screen underneath it.

On the Stock tab, `10 kilo cheeni jodo` is goods in and `cheeni 5 kilo kam karo` takes stock out; unclear
amounts in a count are left blank to fill in.

## Teaching it a new word

1. **Find out what Chrome actually wrote.** It is shown on the billing screen under "you". In Hindi mode English words often arrive in Devanagari (`डन`, `हाफ`, `एमएल`).
2. **See what the parser makes of it:**
   ```bash
   npx tsx -e "import {parseCommand} from './packages/core/src'; console.log(JSON.stringify(parseCommand('हाफ लीटर दूध'), null, 1))"
   ```
   `normalized` shows the Latin form the rules see. A word the parser doesn't know stays as its raw transliteration (before the fix, `हाफ` showed up as `haaph`) and ends up inside the item name.
3. **Add the rule in the right place:**

   | Kind of word | Where |
   |---|---|
   | Another spelling of a word the parser already knows, in Devanagari or Latin (`शुगर` = `sugar`) | `HEARD_AS` in `vocabulary.ts` |
   | Another name for the same goods in every shop (`shakkar` = `cheeni`) | `SAME_ITEM` in `vocabulary.ts` |
   | A container that counts as one packet (`thaili`, `bottle`) | `CONTAINERS` in `vocabulary.ts` |
   | A unit or phrase that needs a pattern (`m l` → `ml`) | `PHRASES` in `normalize.ts` |
   | A number word or fraction (`dhai`, `paune`) | `numbers.ts` |
   | A unit word (`peti`, `katta`) | `UNIT_WORDS` in `parser.ts` |
   | A command word (total, complete, haan, nahi) | the `RE` patterns in `parser.ts` |
   | A "list done" / "cancel list" word | `LIST_DONE` / `LIST_CANCEL` in `parser.ts` |
   | Another name for one shop's item | not code: the shopkeeper adds it in Items, or picks it once from the "kaun sa?" card |

4. **Add a test** in `packages/core/test/core.test.ts`, or a sentence to `packages/core/test/voice-corpus/*.jsonl` (one JSON per line: `text`, expected `intent`, expected `lines`). Run `npm test`. The corpus test prints every sentence that fails and the overall accuracy.

Watch for words that mean something else in Hindi. For example `मिली` is "ml" after a number but "received" elsewhere, so it only counts as a unit right after a number.

## Known limits

- The voice corpus (about 450 sentences) was written by us, not recorded in shops. Grow it with real sentences from the pilot before trusting the accuracy number.
- In Chrome, speech recognition may be processed by Google's servers. This is stated on the sign-in screen.
