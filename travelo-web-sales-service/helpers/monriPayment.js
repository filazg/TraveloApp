const crypto = require('crypto');
const axios = require('axios');

// Pokretanje Monri plaćanja sa servera. Stara web prodaja ovo radi u
// pregledniku, pa su merchant key i authenticity token u javnom bundleu, a
// iznos za digest računa sam kupac. Ovdje iznos dolazi iz narudžbi koje je
// izradio sales servis, a ključ ne napušta backend.
// Na produkciji NEMA rezervnih (testnih) vrijednosti: bez env-a je plaćanje
// isključeno (monriDostupan() = false), a ostatak servisa radi normalno.
const PROD = process.env.APP_ENV === 'prod';
const FORM_URL = process.env.MONRI_FORM_URL || (PROD ? '' : 'https://ipgtest.monri.com/v2/form');
const MERCHANT_KEY = process.env.MONRI_MERCHANT_KEY || (PROD ? '' : 'krilo65#$%&amp;3');
const AUTHENTICITY_TOKEN = process.env.MONRI_AUTHENTICITY_TOKEN || (PROD ? '' : 'cec50256766ed9ba50fc88d7787326494f3f06fe');

// true kad su postavljeni svi podaci za Monri; inače webshop ne nudi plaćanje,
// a povratni pozivi (webhook, povratak preglednika) se odbijaju.
const monriDostupan = () => Boolean(FORM_URL && MERCHANT_KEY && AUTHENTICITY_TOKEN);

const sha512 = (input) => crypto.createHash('sha512').update(input).digest('hex');

// amountCents — cijeli broj u centima; vraća payment_url na koji se kupac šalje.
// Sve tri povratne adrese idu uz uplatu, jer Monri sučelje nema polje za callback
// (izravna potvrda uplate serveru, neovisna o pregledniku kupca).
const initMonriPayment = async ({ order_number, amount_cents, language, success_url, cancel_url, callback_url }) => {
    const order = {
        order_info: order_number,
        order_number,
        amount: amount_cents,
        currency: 'EUR',
        language: language === 'hr' ? 'hr' : 'en',
        transaction_type: 'purchase',
        authenticity_token: AUTHENTICITY_TOKEN,
        digest: sha512(MERCHANT_KEY + order_number + amount_cents + 'EUR'),
        success_url_override: success_url,
        cancel_url_override: cancel_url,
        callback_url_override: callback_url,
    };
    const resp = await axios.post(FORM_URL, order, {
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        timeout: 15000,
        validateStatus: () => true,
    });
    if (resp.status >= 400 || !resp.data?.payment_url) {
        const detalj = JSON.stringify(resp.data || {}).slice(0, 300);
        throw new Error(`Monri form ${resp.status}: ${detalj}`);
    }
    return resp.data.payment_url;
};

module.exports = { initMonriPayment, monriDostupan, MERCHANT_KEY };
