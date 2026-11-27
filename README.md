# Snack-Factory-Website
Frontend (Website): HTML and JavaScript - Lightweight browser based administration, stock and billing screens
Frontend (App): React Native + Expo - Salesman order entry and offline functionality
Backend: Node.js: Login/API handling, order processing, authoritative pricing, stock checks and invoice generation
Database: SQLite - Persistent storage of application data
Mobile local storage: Expo SQLite- Offline orders, cached data and synchronization outbox

# Description
This project is a prototype for a small packaged-food manufacturer. It connects offline field order-taking with a factory-side administration and billing workflow.

# Architecture and data flow
The salesman signs in and selects a role. The app retains the login token on the device so that the app can open without requiring a fresh online login.
Customer, product and price data are cached locally. The salesman can create an order without a network connection.
The app writes the order/receipt to SQLite first. It also creates an outbox record with a phone-generated UUID.
Synchronization is attempted after saving, when connectivity returns, and when the app opens. A background task is an additional retry mechanism.
The server uses the UUID as an idempotency key. Re-sending the same record therefore does not create a second copy, provided the server's duplicate check is applied consistently.
The admin reviews incoming orders. Approval checks stock and performs the described stock deduction as one transaction. The admin can also reject an order, record a payment, create a GST invoice and print it.
The stock page displays products and balances, allows product details to be added/edited (including price, HSN and GST rate), and records packets received from production.

# GST invoice and transaction rules
Product prices are stored in paise, excluding GST, to avoid floating-point currency errors.
The server uses its own current product price. The phone does not get to determine the final taxable price.
For a same-state supply (Tamil Nadu in the benchmark), GST is split into CGST and SGST. For an inter-state supply, IGST is applied.
Invoice numbers are assigned by the server in a transaction, using a financial-year sequence such as INV/2026-27/0001.
Stock validation and the described approval-time stock deduction are performed together in one transaction, so an approval cannot succeed on the basis of a stock check that is separated from the deduction.
