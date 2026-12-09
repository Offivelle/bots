# Spending limits

Offivelle Bots is free and does not sell AI time. Your bots think with an AI plan you already pay for, or with a free model on your computer. This page explains the limits that protect your plan and your wallet.

## Who you pay

- The app is free and open source, and needs no account with us.
- ChatGPT and Claude are paid to their makers, through your own plan. Your plan's own usage limits apply. See [Claude](claude-plan.html), [ChatGPT](chatgpt.html) and [models and limits](models-and-limits.html).
- A free model on your computer (with [Ollama](ollama.html) or [Offivelle Cluster](offivelle-cluster.html)) costs nothing to run.
- Apps you connect may have their own prices. For example, [Composio](composio.html) has a free plan with a monthly limit on actions.

## Spending on a plan {#plan}

With a plan, you pay a fixed price. The top bar shows a spend chip: today's **API-equivalent** cost, which is what the same work would cost with an API key. It is a guide only. Your plan covers the work.

You can set a daily budget even on a plan. It limits only **work that bots start on their own** (tasks and updates):

1. Press the spend chip in the top bar, or open the company name and choose **Edit company & CEO**.
2. Fill in **Daily budget for work agents start on their own** (in US dollars). Empty means no limit.
3. Press **Save**.

When today's cost reaches the budget, background work waits until tomorrow. **Your own messages still go through.** The day changes at midnight UTC, not at your local midnight.

The app also keeps room on a Claude plan by itself: background work waits when the five-hour window is 90% used, and when your plan would start billing extra use. See [Claude](claude-plan.html#limits).

## Pay per use with an API key {#api}

This is advanced, and it is your choice. Instead of your plan, a brain can use an API key from its maker (Anthropic for Claude, OpenAI for Codex). The maker then bills you for every use, in real money.

1. Open **Settings → Brains** and find **Pay per use with an API key (advanced)**.
2. Paste the key. It is saved on your computer and never shown again (only its last characters).
3. Set **Daily limit, in US dollars** to more than 0, and press **Save**.
4. Turn on **Use the key instead of my plan**.

The app does not let you turn this on without a key and a daily limit above 0. With a key in use the limit is hard:

- Every turn counts, including your own messages.
- Each run is given only what is left of today's budget.
- When the day's spending reaches the limit, bots stop with the message "Today's API budget of … is used up". Raise the limit, or wait until tomorrow.

Turn the switch off to go back to your plan.

## Anything that pays waits for you {#pays}

Paying is treated as high risk. If an action's name has words such as pay, charge, refund, buy, order, checkout, subscribe, transfer or invoice, the card says "pays or spends money". It waits for your OK, and on your phone it is never part of "Approve all".

Two cautions:

- The app reads the action's name. It cannot know what every outside service does. Read each card.
- If you choose **Always allow** for an action that moves money, it will stop asking. Do not do that. See [risky actions](risky-actions.html#always).

## Quick checklist

- Using a plan? Optional: set a daily budget for background work.
- Using an API key? Set a low daily limit first, and watch the spend chip.
- Letting a bot use a connected app that costs money? Keep it on "ask first".
