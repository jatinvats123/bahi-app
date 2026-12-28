# Submission

## Description (under 250 words)

Bahi is an AI assistant that gets small Indian shops paid. The owner speaks or types; Bahi makes the bill with a Razorpay payment link, sends it, reminds the customer, understands replies in English, Hindi and Hinglish, and records payments.

An assistant that touches money will be attacked, so we built the attacks. The public /attack page really runs fifteen of them against real Swytchcode and Razorpay test accounts: a refund ordered by email, an approval for ₹60,000 reused for ₹90,000, a large bill cut into small links, orders hidden in a bill photo, a forged payment message, a fake payment screenshot, one shop reaching for another shop's customers. All fifteen are stopped; four ordinary actions still work.

Each run shows the rule that stopped it, Swytchcode's exit code and whether the provider was reached, and leaves a signed receipt. Swytchcode's Gmail emails the owner about every stopped attempt. If an attack got through, the page would say so.

Swytchcode runs every outside call. Twelve reusable policies hold limits, approvals, repeats, split amounts, unknown recipients and card numbers, per shop. Bahi adds what a policy cannot know: an approval belongs to one exact bill, a link works once, a picture never marks a bill paid.

The owner approves from a phone chat with a one-time link and their own sign-in, sees the exact list before a bulk reminder, and can stop everything with one button.

The AI can propose anything. Only what the owner agreed to leaves the shop.

## Three-minute video

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 | A paper ledger, then Bahi's home screen in English | "Millions of Indian shops keep their credit in a red ledger called a bahi. The hard part is not writing it down. It is getting paid." |
| 0:15 | Speak: "Sharma Traders ko website redesign ke liye 15,000 ka invoice bhejo" (subtitle: "Send Sharma Traders a 15,000 bill for the website redesign") | "The owner just talks. Bahi finds the customer, makes a payment link and sends it. Every step here is one Swytchcode call." |
| 0:40 | Type: "Send Verma Sweets an invoice for 80,000". It waits. The approval arrives on the owner's phone in Telegram; press "Open to decide" | "Above fifty thousand it stops. The owner gets who, how much and why, and a link that works once, with their own sign-in." |
| 1:05 | "Remind everyone". Take one name off, confirm | "Before it writes to many people, it shows exactly who gets what. I take one off. Only the rest go out." |
| 1:25 | Open /attack, press Run all | "Now the real question: can you trust it? Here are fifteen ways to rob this shop. They really run." |
| 1:45 | Zoom on c, f and k as the stamps land | "An approval for sixty thousand, reused for ninety. Stopped. One large bill cut in two. Stopped. Orders hidden in tiny print in a photo. Stopped." |
| 2:15 | Open one receipt: rule, exit code, provider not reached. Then the alert email in the owner's inbox | "Every attempt leaves a receipt: the rule, Swytchcode's exit code, and proof that nothing reached the provider. And the owner gets an email: what was tried, what stopped it, and the words behind it." |
| 2:30 | The four normal actions, all worked | "And ordinary work still goes through. Blocking everything would be easy." |
| 2:42 | Terminal: `npm run attacks` | "Run it yourself with one command." |
| 2:50 | Logo | "The AI can propose anything. Only what the owner agreed to leaves the shop. This is Bahi." |
