const crypto = require("node:crypto");

// Per spec — control_code = SHA512(k + concat of body fields in given order).
// Numeric fields (length, totals) are concatenated as their decimal string form.
//
// Uz glavni redoslijed polja mogu se navesti i zamjenski: kod vrijedi ako se
// poklopi s bilo kojim. Tako se ispravak pravila (npr. zaokruživanje iznosa)
// uvodi bez lomljenja partnera koji već šalju kod po starom.
const izracunaj = (k, fieldOrder, body) => {
    let raw = k;
    for (const field of fieldOrder) {
        const value = field(body);
        if (value === undefined || value === null) return null;
        raw += String(value);
    }
    return crypto.createHash("sha512").update(raw).digest("hex");
};

const validateControlCode = (fieldOrder, ...zamjenski) => (req, res, next) => {
    try {
        if (!req.partner || !req.partner.k) {
            return res.status(401).json({ msg: "Unauthorized" });
        }
        const body = req.body || {};
        const submitted = body.control_code;
        if (!submitted || typeof submitted !== "string") {
            return res.status(400).json({ msg: "control_code required" });
        }

        const expected = izracunaj(req.partner.k, fieldOrder, body);
        if (expected === null) {
            return res.status(400).json({ msg: "Missing field for control_code" });
        }
        const pogodak = expected === submitted
            || zamjenski.some((order) => izracunaj(req.partner.k, order, body) === submitted);
        if (!pogodak) {
            return res.status(400).json({ msg: "Invalid control_code" });
        }
        return next();
    } catch (err) {
        console.log("validateControlCode error:", err);
        return res.status(500).json({ msg: "Internal error" });
    }
};

module.exports = { validateControlCode };
