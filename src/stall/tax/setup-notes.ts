/** What an owner reads before turning taxed sales on. The settings page and the agent tools say the same. */
export const taxPrice='Stripe charges for Stripe Tax. As far as Stall knows, in December 2026 that was $0.50 for each paid order sent to a state where you are registered, with 10 calculations included, and $0.05 for each further calculation. Stall asks for a calculation each time a buyer reviews the tax, also when the buyer then does not pay. A refund does not give the fee back. Stripe sets the price: read stripe.com/tax/pricing first.'
export const taxNotTried='Stall’s taxed sales were built from Stripe’s documentation and tested against a simulated Stripe. Only an earlier version was tried once in Stripe’s test mode. Nobody has tried them with a real Stripe account or real money yet. Make your first real order the small one under Try one small order, before customers buy.'
export const taxStaysYours=[
 'Decide with your accountant in which states you must collect.',
 'Register with each state before you collect there. Then add that registration in Stripe, under Tax, Registrations. Stripe calculates no tax for a state you have not added.',
 'Choose the right Stripe tax code for each product.',
 'File each state’s return and pay the state. The tax you collect is not your income. Tax reports in Stall adds it up by state and month.',
 'Watch when your sales oblige you to register in another state.',
]
export const taxStallDoesNot='Stall does not register you, file returns, pay a state or give tax advice.'
export const taxTrial=[
 'Turn on taxed sales here.',
 'Open your own shop as a customer. Order one cheap item to a real address in a state where you are registered, and write down the sales tax that the page shows.',
 'Pay with your own card. The amount on Stripe’s payment page must be the total you reviewed.',
 'Open the order in Stall. Its tax must be the tax you wrote down, and it must name a Stripe tax transaction.',
 'In Stripe, open Tax, then Transactions. You must see one transaction with that amount. Its reference is stall-tax-sale- and the order number.',
 'Refund the order in Stall. Stripe must then show a reversal of the whole amount, and Tax reports in Stall must show zero tax for that state.',
 'If anything differs, turn taxed sales off again and settle that order in Stripe by hand.',
]
export const taxLimits=[
 'Only a shop that sells in US dollars and ships from the United States to the United States can use it.',
 'Pickup cannot be combined with taxed sales. Bank transfer is not offered while they are on.',
 'Store credit works when it pays for the whole order, tax included. Gift cards cannot pay at checkout, with or without tax.',
 'Orders you enter by hand and orders moved from another shop never go through Stripe Tax. Tax reports in Stall leave their tax out.',
 'A payment page that was open before you turned taxed sales on stays payable without tax: for up to 35 minutes, or a day when the order is downloads only.',
 'While taxed sales are on, a product without a Stripe tax code cannot be bought.',
 'A refund for a price difference after an exchange is made by a person, as a refund that includes its share of the tax.',
]
