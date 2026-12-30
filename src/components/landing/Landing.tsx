import { CalendarCheckIcon } from "@phosphor-icons/react/ssr";
import Link from "next/link";
import { APP_NAME } from "@/lib/brand";
import { MascotFilm } from "./MascotFilm";

const gold = "inline-flex h-14 items-center rounded-full bg-[#ffc23d] px-7 font-serif text-[20px] font-bold whitespace-nowrap text-[#062b20] hover:brightness-105 active:translate-y-px";

function Bubble({ from, children }: { from: "us" | "them"; children: React.ReactNode }) {
  return <div className={`max-w-[34ch] rounded-[22px] px-5 py-3.5 text-[17px] leading-snug ${from === "us" ? "ml-auto rounded-br-md bg-[#ffc23d] text-[#062b20]" : "rounded-bl-md bg-white text-[#0a2a20]"}`}>{children}</div>;
}

/** What a visitor sees at "/": the problem and the result first, how it is kept safe after that. */
export function Landing() {
  const facts = [
    { n: "15 of 15", text: "tricks stopped in our own tests. Run them yourself, live." },
    { n: "3 seconds", text: "from a test payment to the owner's ledger." },
    { n: "1 yes", text: "from you before any bill above your limit goes out." },
  ];
  return (
    <div className="bg-[#03231a] text-white">
      <header className="z-20 flex xl:absolute xl:inset-x-0 xl:top-0 items-center justify-between gap-4 px-5 py-5 sm:px-10 xl:px-14">
        <span className="font-serif text-[34px] leading-none font-extrabold tracking-[-0.05em]">{APP_NAME}</span>
        <nav aria-label="Main" className="flex items-center gap-6 text-[16px] font-semibold">
          <Link href="/attack" className="hidden underline-offset-4 hover:underline sm:inline">Try to fool it</Link>
          <Link href="/pricing" className="hidden underline-offset-4 hover:underline sm:inline">Pricing</Link>
          <Link href="/login" className="underline-offset-4 hover:underline">Sign in</Link>
        </nav>
      </header>

      <section className="relative xl:h-[min(56.25vw,100dvh)] xl:min-h-[640px]">
        <MascotFilm className="relative h-[92vw] max-h-[560px] xl:absolute xl:inset-0 xl:h-full xl:max-h-none" />
        <div className="relative z-10 px-5 pt-8 pb-14 sm:px-10 xl:flex xl:h-full xl:w-[620px] xl:flex-col xl:justify-center xl:px-14 xl:py-0">
          <h1 className="font-serif text-[clamp(52px,6.4vw,104px)] leading-[0.9] font-extrabold tracking-[-0.045em]">Get paid. Skip the chasing.</h1>
          <p className="mt-6 max-w-[34ch] text-[20px] leading-snug sm:text-[22px]">{APP_NAME} follows up on late bills for small businesses, and never moves money without your say-so.</p>
          <div className="mt-8"><Link href="/live" className={gold}>Try the live demo</Link></div>
        </div>
      </section>

      <section aria-labelledby="chase" className="bg-[#c90e67] px-5 py-20 sm:px-10 xl:px-14 xl:py-28">
        <div className="mx-auto grid max-w-[1240px] gap-12 lg:grid-cols-[1fr_1.05fr] lg:items-center">
          <div>
            <h2 id="chase" className="font-serif text-[clamp(40px,4.6vw,68px)] leading-[0.95] font-extrabold tracking-[-0.04em]">It writes the awkward message for you</h2>
            <p className="mt-5 max-w-[46ch] text-[19px] leading-relaxed">It reminds late customers politely, understands the reply, and waits when someone names a day. If a customer is upset or disputes the bill, it stops and tells you.</p>
          </div>
          <figure>
            <div className="space-y-3">
              <Bubble from="us">Hello Gupta Electronics, a small reminder about the bill for ₹32,500. When could you pay?</Bubble>
              <Bubble from="them">I will pay on Friday</Bubble>
              <p className="flex items-center gap-3 rounded-[18px] bg-[#8f0a4a] px-5 py-3.5 text-[17px] font-semibold"><CalendarCheckIcon size={24} weight="fill" aria-hidden className="shrink-0 text-[#ffc23d]" />Friday saved. No more reminders until then.</p>
            </div>
            <figcaption className="mt-4 text-[15px]">An example conversation.</figcaption>
          </figure>
        </div>
      </section>

      <section aria-labelledby="fool" className="px-5 py-20 sm:px-10 xl:px-14 xl:py-28">
        <div className="mx-auto max-w-[1240px]">
          <h2 id="fool" className="max-w-[13ch] font-serif text-[clamp(44px,6vw,92px)] leading-[0.92] font-extrabold tracking-[-0.045em]">Go on, try to fool it</h2>
          <p className="mt-5 max-w-[56ch] text-[19px] leading-relaxed text-[#cfe5da]">Fake refunds, changed phone numbers, orders hidden inside a bill. Before a bill, message or refund leaves, Swytchcode checks it against rules the AI cannot change.</p>
          <div className="mt-8"><Link href="/attack" className={gold}>Send it a fake refund</Link></div>
          <dl className="mt-16 grid gap-4 md:grid-cols-[1.25fr_1fr_1fr]">
            {facts.map((f, i) => (
              <div key={f.n} className={`flex flex-col rounded-[24px] px-7 pt-6 pb-7 ${i === 0 ? "bg-[#ffc23d] text-[#062b20]" : "bg-[#0b4d39]"}`}>
                <dt className="order-2 mt-1 max-w-[30ch] text-[18px] leading-snug">{f.text}</dt>
                <dd className="font-serif text-[clamp(46px,5vw,76px)] leading-none font-extrabold tracking-[-0.05em]">{f.n}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <footer className="flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-white/15 px-5 py-8 text-[16px] sm:px-10 xl:px-14">
        <Link href="/pricing" className="underline-offset-4 hover:underline">Pricing</Link>
        <Link href="/status" className="underline-offset-4 hover:underline">Status</Link>
        <span className="text-[#cfe5da] sm:ml-auto">The demo uses Razorpay test payments. No real money moves.</span>
      </footer>
    </div>
  );
}
