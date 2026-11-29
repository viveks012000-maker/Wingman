'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname,'..');
const landing = fs.readFileSync(path.join(root,'index.html'),'utf8');
assert(!landing.includes('shortly after uploading'));
assert(!landing.includes('Encrypted Local Buffers'));
assert(landing.includes('provider retention are explained in our Privacy Policy'));
async function main() {
    // Load fixed repository modules normally; never evaluate file text as code.
    global.window = { addEventListener() {} };
    global.document = { readyState: 'loading', addEventListener() {} };
    require('../config.js');
    const currencyContext = { window: global.window };
    assert.equal(typeof global.window.wingmanCurrency.getPaymentConfig, 'function', 'pricing disclosure and checkout client must share the same backend payment-config request');
    assert.deepEqual(global.window.wingmanCurrency.supportedCurrencies,['INR']);
    assert.equal(global.window.wingmanCurrency.canonicalize('usd'),'INR');
    assert.equal(global.window.wingmanCurrency.formatPlanSale('limited','USD'),'₹4,499');
    assert.equal(global.window.wingmanCurrency.canonicalize('EUR'),'INR');
    const catalog = require('../config/pricingCatalog').PRICING_CATALOG;
    const sql = fs.readFileSync(path.join(root,'migrations/016_razorpay_payment_ledger.sql'),'utf8');
    const paymentMigration = fs.readFileSync(path.join(root,'migrations/019_razorpay_live_modes_and_reconciliation.sql'),'utf8');
    const authClient = fs.readFileSync(path.join(root,'supabaseClient.js'),'utf8');
    assert(authClient.includes('window.wingmanPayments.reconcilePendingOrder'), 'an authenticated session must retry pending payment recovery');
    assert(paymentMigration.includes('razorpay_events_append_only'), 'provider event evidence must be append-only');
    for (const [id,plan] of Object.entries(catalog)) {
        assert.equal(currencyContext.window.WINGMAN_PRICING_CATALOG[id].credits,plan.credits);
        assert.equal(currencyContext.window.WINGMAN_PRICING_CATALOG[id].prices.INR.amountMinor,plan.prices.INR.amountMinor);
        assert.equal(currencyContext.window.WINGMAN_PRICING_CATALOG[id].prices.USD,undefined,'the client plan catalog must not expose a USD price');
        assert.equal(currencyContext.window.wingmanCurrency.formatPlanSale(id,'USD'),plan.prices.INR.formattedSale,'legacy USD requests must stay on the INR display');
        assert(sql.includes(`plan_id='${id}' AND credits=${plan.credits} AND amount_minor=${plan.prices.INR.amountMinor}`));
        assert(paymentMigration.includes(`plan_id = '${id}' AND credits = ${plan.credits}`), 'forward migration must preserve the INR catalog package quantities');
    }
    let sharedConfigRequests = 0;
    global.window.getApiBase = () => 'https://backend.example';
    global.fetch = async (url, options) => {
        sharedConfigRequests++;
        assert.equal(url, 'https://backend.example/api/payments/config');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.credentials, 'omit');
        return { ok: true, json: async () => ({ success: true, enabled: false, mode: 'disabled', currency: 'INR', keyId: null, availablePlanIds: [] }) };
    };
    assert.equal((await currencyContext.window.wingmanCurrency.getPaymentConfig()).mode, 'disabled');
    assert.equal((await currencyContext.window.wingmanCurrency.getPaymentConfig()).enabled, false);
    assert.equal(sharedConfigRequests, 1, 'pricing and checkout must reuse a single no-store status request');

    let selectedCurrency = 'INR';
    let checkout, verified = false, rejectVerify = false, refreshes = 0, providerOpened = 0;
    const posts = [], notices = [], buttonClasses = new Set(['cursor-not-allowed']);
    const button = {classList:{contains:name=>buttonClasses.has(name),toggle:(name,force)=>force?buttonClasses.add(name):buttonClasses.delete(name)}};
    const label = {}, notice = {};
    const window = {
        wingmanCurrency: { getCurrency: () => selectedCurrency },
        currentSupabaseSession: { access_token: 'fixture' }, getApiBase: () => 'https://backend.example',
        showToast: text => notices.push(text), checkCreditBalance: async () => { assert(verified); refreshes++; },
        Razorpay: function (options) { checkout = options; this.on = function () {}; this.open = () => providerOpened++; }
    };
    const document = {
        readyState: 'complete',
        getElementById: id => ({confirmPurchaseBtn:button,purchaseBtnText:label,paymentAvailabilityNotice:notice}[id]),
        querySelector: () => ({value:'starter'})
    };
    const fetch = async (url, options) => {
        if (url.endsWith('/config')) return {ok:true,json:async()=>({success:true,enabled:true,mode:'test',currency:'INR',keyId:'rzp_test_fixture',availablePlanIds:['starter','pro','elite','limited']})};
        assert.equal(options.headers.Authorization,'Bearer fixture');
        posts.push({url,body:JSON.parse(options.body)});
        if (url.endsWith('/orders')) return {ok:true,json:async()=>({keyId:'rzp_test_fixture',orderId:'order_fixture',amount:44900,currency:'INR',mode:'test',name:'Starter Pack'})};
        assert(url.endsWith('/verify'));
        if (rejectVerify) return {ok:false,json:async()=>({success:false,error:'Invalid payment signature.'})};
        verified = true; return {ok:true,json:async()=>({success:true,credits:270})};
    };
    global.window = window; global.document = document; global.fetch = fetch;
    require('../payments-client.js');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(button.disabled,false); assert(button.classList.contains('cursor-pointer')); assert(!button.classList.contains('cursor-not-allowed')); assert(notice.textContent.includes('no real money'));
    selectedCurrency = 'USD'; window.wingmanPayments.sync();
    assert.equal(button.disabled,true); assert(button.classList.contains('cursor-not-allowed')); assert(!button.classList.contains('cursor-pointer')); assert(label.textContent.includes('choose INR'));
    await window.wingmanPayments.purchase();
    assert.equal(posts.length,0); assert.equal(providerOpened,0);
    assert(notices.some(text => text.includes('USD prices are for display only')));
    selectedCurrency = 'INR'; window.wingmanPayments.sync(); assert.equal(button.disabled,false); assert(button.classList.contains('cursor-pointer')); assert(!button.classList.contains('cursor-not-allowed'));
    await window.wingmanPayments.purchase();
    assert.equal(providerOpened,1); assert.equal(refreshes,0); assert.deepEqual(posts[0].body,{planId:'starter',currency:'INR'});
    checkout.modal.ondismiss(); assert.equal(button.disabled,false); assert.equal(refreshes,0);
    await window.wingmanPayments.purchase();
    const callback={razorpay_order_id:'order_fixture',razorpay_payment_id:'pay_fixture',razorpay_signature:'fixture'};
    rejectVerify=true; await checkout.handler(callback);
    assert.equal(refreshes,0); assert(notices.includes('Invalid payment signature.'));
    rejectVerify=false; await window.wingmanPayments.purchase(); await checkout.handler(callback);
    assert.equal(refreshes,1); assert.equal(button.disabled,false);
    window.currentSupabaseSession=null; const before=posts.length;
    await window.wingmanPayments.purchase(); assert.equal(posts.length,before);
    assert(notices.includes('Please sign in to purchase credits.'));

    // Disabled production checkout must not imply that switching to INR enables payments.
    const disabledButton = {}, disabledLabel = {}, disabledNotice = {};
    global.window = {wingmanCurrency:{getCurrency:()=> 'USD'},getApiBase:()=> 'https://backend.example'};
    global.document = {
        readyState:'complete',
        getElementById:id=>({confirmPurchaseBtn:disabledButton,purchaseBtnText:disabledLabel,paymentAvailabilityNotice:disabledNotice}[id])
    };
    global.fetch = async()=>({ok:true,json:async()=>({enabled:false,mode:'test',currency:'INR'})});
    delete require.cache[require.resolve('../payments-client.js')];
    require('../payments-client.js');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(disabledButton.disabled,true);
    assert.equal(disabledLabel.textContent,'Purchasing not yet enabled');
    assert(disabledNotice.textContent.includes('Paid checkout is unavailable in production'));

    // USD collection remains blocked even if a future backend accidentally returns a live USD mode.
    const usdButton = {}, usdLabel = {}, usdNotice = {};
    global.window = {wingmanCurrency:{getCurrency:()=> 'USD'},getApiBase:()=> 'https://backend.example'};
    global.document = {
        readyState:'complete',
        getElementById:id=>({confirmPurchaseBtn:usdButton,purchaseBtnText:usdLabel,paymentAvailabilityNotice:usdNotice}[id])
    };
    global.fetch = async()=>({ok:true,json:async()=>({success:true,enabled:true,mode:'live_usd',currency:'USD',keyId:'rzp_live_fixture',availablePlanIds:['starter']})});
    delete require.cache[require.resolve('../payments-client.js')];
    require('../payments-client.js');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(usdButton.disabled,true, 'USD checkout must stay disabled even if the backend response is misconfigured');
    assert(usdNotice.textContent.includes('Paid checkout is unavailable in production'));

    const invalidSuccessButton = {}, invalidSuccessLabel = {}, invalidSuccessNotice = {};
    global.window = {wingmanCurrency:{getCurrency:()=> 'INR'},getApiBase:()=> 'https://backend.example'};
    global.document = {
        readyState:'complete',
        getElementById:id=>({confirmPurchaseBtn:invalidSuccessButton,purchaseBtnText:invalidSuccessLabel,paymentAvailabilityNotice:invalidSuccessNotice}[id])
    };
    global.fetch = async()=>({ok:true,json:async()=>({success:false,enabled:true,mode:'live_inr',currency:'INR',keyId:'rzp_live_fixture',availablePlanIds:['starter']})});
    delete require.cache[require.resolve('../payments-client.js')];
    require('../payments-client.js');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(invalidSuccessButton.disabled,true, 'a failed configuration response must not enable checkout');
    console.log('PASS: Checkout client sends only planId and supported currency, blocks USD collection, never optimistically grants credits, handles dismissal/verification failure, and refreshes after server verification. Catalog mirrors match.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
