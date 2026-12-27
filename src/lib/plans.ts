/** What /pricing shows. No billing is connected: changing this file changes the page and nothing else. */
export interface Plan {
  id: string;
  name: string;
  /** Rupees a month, before GST. 0 = free. */
  monthlyInr: number;
  forWhom: string;
  features: string[];
  highlight?: boolean;
}

export const PLANS: readonly Plan[] = [
  { id: "shuru", name: "Shuru", monthlyInr: 0, forWhom: "Pehli baar aazmaane ke liye", features: ["Mahine mein 20 payment link", "50 customer", "Reminder email se"] },
  { id: "dukaan", name: "Dukaan", monthlyInr: 499, forWhom: "Roz udhaar dene wali dukaan ke liye", features: ["Mahine mein 300 payment link", "1,000 customer", "Customer ke jawab samajhna aur follow-up", "Tally aur Excel export"], highlight: true },
  { id: "karobaar", name: "Karobaar", monthlyInr: 1_499, forWhom: "Staff wale business ke liye", features: ["Mahine mein 1,500 payment link", "Customer ki koi seema nahi", "5 staff login", "Formal notice aur MSMED byaaj"] },
];
export const EVERY_PLAN = ["Bade payment par aapki approval", "Bade refund band", "Har kaam ka record", "Sab rok do button"] as const;
