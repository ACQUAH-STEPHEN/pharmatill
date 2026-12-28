# 💊 PharmaTill
Pharmacy / drug store system: sales, stock with expiry dates, debts, expenses, reports and staff accounts.
Plain HTML, CSS and JavaScript (no build step) + Supabase + Vercel.

![Home screen](docs/images/2-home.png)

**How to use it:** [picture guide](docs/user-guide.md)

## 🚀 Set up one shop

```mermaid
flowchart LR
  A[1 Supabase: run schema.sql] --> B[2 Create owner user] --> C[3 Edit config.js] --> D[4 Push to GitHub] --> E[5 Deploy on Vercel]
```

1. **Supabase:** New project (pick a region near Ghana, e.g. in Europe). Open **SQL Editor**, paste all of `supabase/schema.sql`, press **Run**. Then do the same with `supabase/update-pictures.sql` and `supabase/update-offline.sql`.
2. **Owner account:** **Authentication → Users → Add user** (tick auto-confirm). *The first user becomes the owner.*
   Then in the Authentication sign-up settings, **turn OFF "Allow new users to sign up"**.
3. **config.js:** paste the Project URL and the **anon / publishable** key. ⚠️ Never the `service_role` / secret key.
4. **GitHub:** create a **private** repository and upload everything in this folder.
5. **Vercel:** Add New → Project → import the repository. Framework preset **Other**, no build command. Deploy.
6. Sign in, open **Settings**, enter the shop name, address and phone.
7. Optional: put a real photo of the shop's shelves in the main folder, named `login.jpg`, to use it on the sign-in screen. Keep it under 500 KB.

## 🏪 Sell it to the next shop
Every shop gets its **own database**, so no shop can ever see another's records.

1. In GitHub, make a branch for the shop, e.g. `shop-adom`.
2. New Supabase project → run `schema.sql`, `update-pictures.sql` and `update-offline.sql` → add the owner.
3. On that branch, change `config.js` (URL, key, colour).
4. New Vercel project from the same repo, with that branch as its **Production Branch**.

To give a shop new features later, merge `main` into its branch (keep its `config.js`). Database changes must be run in each shop's Supabase.

## 💰 Hosting costs to include in your price (checked December 2026)
- **Vercel Hobby (free) is for non-commercial use only.** Use Vercel Pro once you sell this. See [fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines).
- **Supabase free** allows 2 active projects, and pauses a project after a week of inactivity. For paying shops use Pro, which also gives daily backups. See [pricing](https://supabase.com/pricing).

## ⚠️ Know before selling
- **Offline:** selling and checking stock work without internet on a device that has signed in and opened the app online before. Everything else needs internet.
- Two devices selling offline can both sell the last item. The second sale then waits under **⏳ Waiting** until the stock count is corrected.
- Clearing the browser's data deletes sales that have not been sent.
- The first sign-up owns the shop, so create the owner straight after running the SQL.
- The Pharmacy Council's rules decide what each type of outlet may sell. The prescription tick-box is only a reminder.
