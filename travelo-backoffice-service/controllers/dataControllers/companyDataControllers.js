const { getSequelize } = require("../../config/database");


const sequelize = getSequelize();

const getCompanyDataController = async(req,res)=>{
    const { CompanyModel } = req.app.locals.models;
    try {
        const companyData = await CompanyModel.findOne({
            attributes: { exclude: ['createdAt','updatedAt'] },
        })
        res.send({
            status:200,
            data:{
                company:companyData
            }
        })
    } catch (error) {
        console.log(error)
        res.send({
            status:500,
            data:{
                error
            }
        })
    }
}

// OIB po ISO 7064 (mod 11,10).
const oibIspravan = (v) => {
    const oib = String(v || '').trim();
    if (!/^\d{11}$/.test(oib)) return false;
    let a = 10;
    for (let i = 0; i < 10; i++) {
        a = (a + Number(oib[i])) % 10 || 10;
        a = (a * 2) % 11;
    }
    return (11 - a) % 10 === Number(oib[10]);
};

// Tvrtka je u bazi samo jedna. Na novoj (praznoj) bazi je još nema, pa prvo
// spremanje stvara zapis; tada su obavezni OIB i oznaka, jer o OIB-u ovise
// računi, a o oznaci TID-ovi uređaja. Svako sljedeće mijenja postojeći zapis.
const updateCompanyDataController = async(req,res)=>{
    const { CompanyModel } = req.app.locals.models;
    try {
        const data = req.body?.body || req.body
        const polja = {
            name:data.name,
            additional_name:data.additional_name,
            address:data.address,
            postal_code:data.postal_code,
            town:data.town,
            ...(data.contact_tel !== undefined ? { contact_tel: data.contact_tel } : {}),
            ...(data.contact_email !== undefined ? { contact_email: data.contact_email } : {}),
            ...(data.contact_person !== undefined ? { contact_person: data.contact_person } : {}),
            ...(data.legal_id !== undefined ? { legal_id: data.legal_id } : {}),
            ...(data.vat_id !== undefined ? { vat_id: data.vat_id } : {}),
            ...(data.iban !== undefined ? { iban: data.iban } : {}),
            ...(data.swift !== undefined ? { swift: data.swift } : {}),
            ...(data.bank_name !== undefined ? { bank_name: data.bank_name } : {}),
            ...(data.saop_organization_id !== undefined ? { saop_organization_id: data.saop_organization_id } : {}),
            ...(data.saop_link_to_book !== undefined ? { saop_link_to_book: data.saop_link_to_book } : {}),
            ...(data.saop_default_customer !== undefined ? { saop_default_customer: data.saop_default_customer } : {}),
        }
        const poruka = await sequelize.transaction(async (t) => {
            // Dva istovremena prva unosa (dvostruki klik, dva VM-a) ne smiju
            // stvoriti dvije tvrtke.
            await sequelize.query('LOCK TABLE company IN SHARE ROW EXCLUSIVE MODE', { transaction: t })
            const postojeca = await CompanyModel.findOne({ transaction: t })
            const acr = String(data.acr || '').trim().toUpperCase()
            const acrIspravan = /^[A-Z0-9]{3}$/.test(acr)
            const PORUKA_OIB = 'OIB tvrtke nije ispravan.'
            const PORUKA_ACR = 'Oznaka tvrtke mora imati točno 3 slova ili znamenke.'
            if (!postojeca) {
                if (!String(data.name || '').trim()) return 'Naziv tvrtke je obavezan.'
                if (!oibIspravan(data.legal_id)) return PORUKA_OIB
                if (!acrIspravan) return PORUKA_ACR
                await CompanyModel.create({
                    ...polja,
                    additional_name: data.additional_name || '',
                    legal_id: String(data.legal_id).trim(),
                    acr,
                    is_active: true,
                }, { transaction: t })
                return null
            }
            // Bez id-a je poslan prvi unos, a tvrtka u međuvremenu već postoji.
            const id = data.id || data.uuid
            if (!id) return 'Tvrtka je već upisana — osvježite stranicu.'
            // OIB i oznaka koji su ostali prazni smiju se naknadno upisati;
            // već upisana oznaka se ne mijenja.
            if (!postojeca.legal_id && data.legal_id && !oibIspravan(data.legal_id)) return PORUKA_OIB
            if (!postojeca.acr && acr) {
                if (!acrIspravan) return PORUKA_ACR
                polja.acr = acr
            }
            await CompanyModel.update(polja, {
                where: { id },
                transaction: t,
            })
            return null
        })
        if (poruka) return res.send({ status:400, data:{ message: poruka } })
        res.send({
            status:200,
        })
    } catch (error) {
        console.log(error)
        res.send({
            status:500,
            data:{
                error
            }
        })
    }
}

module.exports = {
    getCompanyDataController,
    updateCompanyDataController
}