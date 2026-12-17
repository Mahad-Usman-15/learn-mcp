Live `/mcp` URL: https://learn-mcp-step-05.mahadusman2008.workers.dev/mcp

Done when Claude and ChatGPT can explain the sales design, answer questions using their connected company's Neon data, and reproduce the January spreadsheet discrepancy.

## From spreadsheet to 3NF

The fictional Stockroom fixture covers January through December 2026. It has 45 raw spreadsheet rows, 36 orders, and 48 order lines once the three multi-product cells are split.

| Design | Change and reason |
| --- | --- |
| Flat spreadsheet | `staging.flat_sales` repeats names, emails, cities, product names, categories, and catalog prices. For January through March, an order's first row stores two products in parallel pipe-separated cells. |
| 1NF | `staging.sales_1nf` splits the product, quantity, and price cells together, keeping their positions aligned. Each cell holds one value and `(org_id, order_id, line_no)` identifies a single order line. |
| 2NF | `staging.orders_2nf` stores order date and customer details once per `(org_id, order_id)`. These attributes depended on the order part of the original key. `staging.order_items_2nf` keeps the product and sale facts for each line. |
| 3NF | `sales.customers` owns customer facts, `sales.categories` owns category facts, and `sales.products` owns catalog details. `sales.orders` links to its customer; `sales.order_items` links each order to its products. Where the fixture disagrees on a customer's city, the latest order supplies the canonical customer record. |

`order_items.unit_price` is the price charged on that line, which can differ from the catalog price. Updating today's catalog cannot change historical revenue. Every foreign key includes `org_id`: an order for one company cannot refer to a customer who only exists in another. Every tool query also filters on the company from the verified OAuth token. Step 06 will add database-enforced row-level security.

```mermaid
erDiagram
    CUSTOMERS ||--o{ ORDERS : places
    ORDERS ||--o{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : appears_on
    CATEGORIES ||--o{ PRODUCTS : classifies
    CUSTOMERS {
        text org_id PK
        text customer_id PK
        text name
        text email
        text city
    }
    CATEGORIES {
        text org_id PK
        text category_id PK
        text name
    }
    PRODUCTS {
        text org_id PK, FK
        text product_id PK
        text category_id FK
        text name
        numeric catalog_price
    }
    ORDERS {
        text org_id PK, FK
        text order_id PK
        text customer_id FK
        date ordered_on
    }
    ORDER_ITEMS {
        text org_id PK, FK
        text order_id PK, FK
        integer line_no PK
        text product_id FK
        integer quantity
        numeric unit_price
    }
```

### What goes wrong in the spreadsheet

- **Update:** Alder Market appears in Seattle and Portland. The flat sheet has copies of the city on different rows, so changing only some rows gives inconsistent reports.
- **Insert:** A new customer cannot be recorded in the spreadsheet without supplying a sale. Postgres rejects the demonstration insert on a required sale column. In 3NF, a customer can exist before its first sale.
- **Delete:** Removing all Beacon Home sales from the flat sheet removes its customer record, too. The demonstration script rolls back this deletion.

January's total is **$101.00** in both designs. The spreadsheet assigns $45.00 to Seattle and $20.00 to Portland; the normalized design assigns Alder Market's full $65.00 to its canonical city, Portland. Tacoma stays at $36.00. Across the year, the split spreadsheet and normalized design both have 120 units and $1,212.00 in sales.

## Run and deploy

Run commands from `step-05-relational-databases/`. Use an empty `step-05` Neon branch for the deployed copy and a `step-05-dev` child for local work. On each branch, use a direct admin connection to run the numbered migrations. Keep `NEON_ADMIN_URL` in a private shell environment, separate from the Worker's `.dev.vars`. To select a branch explicitly using a git-ignored file, put `NEON_ADMIN_URL` in `.env.neon-dev` or `.env.neon-step-05` and use, for example, `node --env-file=.env.neon-dev scripts/db.mjs migrate`.

```sh
npm ci
npm run typecheck
npm test
npm run db:migrate
npm run db:anomalies   # use the dev branch
```

Create `stockroom_sales_reader` as a plain Postgres login without role memberships. For example, from an admin `psql` session for each branch:

```sql
CREATE ROLE stockroom_sales_reader LOGIN;
\password stockroom_sales_reader
```

Run `npm run db:grant-read` with the admin connection for each branch. Use the **reader** username and password with that branch's endpoint and database for `NEON_DATABASE_URL`. URL-encode special characters in the password. Put the dev reader URL, local `AUTH_ORIGIN`, and a local Better Auth secret in `.dev.vars`, using `.dev.vars.example` as the template. For local auth, apply `npx wrangler d1 migrations apply AUTH_DB --local`, then run `npm run dev` and connect the MCP Inspector to `http://localhost:8787/mcp`.

For deployment, create the separate D1 database `learn-mcp-step-05-auth`, replace the placeholder `database_id` in `wrangler.jsonc`, and apply `npx wrangler d1 migrations apply AUTH_DB --remote`. Confirm `AUTH_ORIGIN` matches the new Worker's origin. Set fresh `BETTER_AUTH_SECRET` and the deployed branch's reader `NEON_DATABASE_URL` through `npx wrangler secret put`, then run `npm run deploy`.

Sign in to the corresponding Worker to create the test company. Find that company's `id` in the `organization` table of the matching auth database. With `NEON_ADMIN_URL` pointed at the matching branch, run `npm run db:seed -- <company-id> --local` for dev or `npm run db:seed -- <company-id> --remote` for the deployment. The seed command verifies the company exists in that D1 database. The seeding transaction copies the fictional dataset once into an otherwise empty company.

## Client verification

In Claude and ChatGPT, connect to the Step 05 `/mcp` URL with OAuth and select the seeded company. Use January 2026 so the results are reproducible:

| Prompt | Expected evidence |
| --- | --- |
| Explain the Stockroom sales schema. How do orders link to customers and products? | Five tables, tenant-scoped keys, and historical sale price on order items. |
| What was Stockroom's revenue in January 2026? | $101.00. |
| Who bought the most in January 2026 by revenue? | Alder Market, $65.00. |
| What was the top product by January 2026 revenue? | Kraft Wrap, $56.00. |
| Why did the old spreadsheet give Alder Market two cities in January 2026? Compare revenue by city. | Seattle and Portland in the spreadsheet, Portland in 3NF, and the same overall revenue. |

### Verification so far

- Type checks, all nine automated tests, the Wrangler deployment dry run, and the dependency audit passed.
- A local OAuth sign-in reached the actual D1-backed Worker. MCP Inspector listed the four read-only tools and `describe_schema` returned all five sales tables.
- The PostgreSQL suite runs the migrations and all ten queries locally. The Worker test uses a mocked Neon HTTP response to verify that it sends only the authenticated company to the database.
- All four migrations applied on both `step-05-dev` and the fresh `step-05` Neon branch. Re-running against `step-05` applied zero migrations. On both branches, the read-only role ran all ten reports and the spreadsheet comparison against the demo data.
- `learn-mcp-step-05` is deployed with its own D1 auth database. The live `/mcp` challenge and both OAuth discovery documents passed.

The learner's Personal company is seeded. Its January 2026 revenue was verified in hosted Neon as $101.00. The January revenue check returned 101.00 in both [Claude](claude.png) and [ChatGPT](chatgpt.png), matching the database result. Claude noted that its tool response did not specify a currency.

## Reflection

- **What I learned:** Normalizing sales data can fix inconsistent customer details without changing the sales totals.
- **What was hard and how I got past it:** I needed to tell whether a difference came from correcting the data or losing a sale. Comparing the spreadsheet and normalized reports showed that Alder Market’s city was consistent and overall revenue stayed the same.
- **What I’ll learn next:** I want to learn how row-level security can still protect each company’s records if a query leaves out its company filter.
