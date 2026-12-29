const { getSequelize } = require("../../config/database")

const sequelize = getSequelize();

const getPaymentTypesDataController = async(req,res)=>{
    const {PaymentTypesModel} = req.app.locals.models;
    
    try {
        const paymentTypesData = await PaymentTypesModel.findAll()
        res.send({
            status:200,
            data:{
                payment_types:paymentTypesData
            }
        })
    } catch (error) {
        console.log(error)
        res.send({
            status: 500,
            data: error
        })
    }
}

// Oznake načina plaćanja kakve poznaje fiskalizacija. O njima ovise naplata
// (T = plaća se naknadno), oznaka na e-računu, povrat novca i ponuda na blagajni.
const OZNAKE = [
    { acr: 'G', naziv: 'Gotovina' },
    { acr: 'K', naziv: 'Kartica' },
    { acr: 'T', naziv: 'Transakcijski račun' },
    { acr: 'C', naziv: 'Ček' },
    { acr: 'O', naziv: 'Ostalo' },
];

// Sistem → Tipovi plaćanja: popis s brojem sredstava koja tip koriste.
const getPaymentTypesAdminController = async (req, res) => {
    const { PaymentTypesModel, PaymentMethodsModel } = req.app.locals.models;
    try {
        const [tipovi, sredstva] = await Promise.all([
            PaymentTypesModel.findAll({ attributes: { exclude: ['createdAt', 'updatedAt'] }, order: [['id', 'ASC']], raw: true }),
            PaymentMethodsModel.findAll({ attributes: ['name', 'payment_type_uuid'], raw: true }),
        ]);
        return res.send({
            payment_types: tipovi.map((t) => ({
                ...t,
                used_by: sredstva.filter((s) => s.payment_type_uuid === t.uuid).map((s) => s.name),
            })),
            oznake: OZNAKE,
        });
    } catch (error) {
        console.log('getPaymentTypesAdminController', error);
        return res.status(500).send({ message: 'Tipovi plaćanja nisu dohvaćeni.' });
    }
};

const savePaymentTypeController = async (req, res) => {
    const { PaymentTypesModel, PaymentMethodsModel } = req.app.locals.models;
    try {
        const b = req.body?.body || {};
        const name = String(b.name || '').trim();
        const acr = String(b.acr || '').trim().toUpperCase();
        const fiscalization = b.fiscalization === true || b.fiscalization === 'true';
        if (!name) return res.status(400).send({ message: 'Upišite naziv.' });

        const ishod = await sequelize.transaction(async (transaction) => {
            const svi = await PaymentTypesModel.findAll({ transaction });
            const postojeci = b.uuid ? svi.find((t) => t.uuid === b.uuid) : null;
            if (b.uuid && !postojeci) return { status: 404, message: 'Tip plaćanja ne postoji.' };
            if (svi.some((t) => t !== postojeci && t.name.trim().toLowerCase() === name.toLowerCase())) {
                return { status: 409, message: `Tip plaćanja „${name}" već postoji.` };
            }
            // Zatečena oznaka smije ostati i kad nije s popisa.
            const mijenjaOznaku = !postojeci || postojeci.acr !== acr;
            if (mijenjaOznaku && !OZNAKE.some((o) => o.acr === acr)) return { status: 400, message: 'Odaberite oznaku.' };
            if (postojeci && mijenjaOznaku) {
                // Sredstva plaćanja i izdani računi nose kopiju oznake, pa bi
                // promjena razdvojila stare i nove račune.
                const koristi = await PaymentMethodsModel.count({ where: { payment_type_uuid: postojeci.uuid }, transaction });
                if (koristi) return { status: 409, message: 'Oznaka se ne može mijenjati jer tip koriste sredstva plaćanja.' };
            }
            if (postojeci) await postojeci.update({ name, acr, fiscalization }, { transaction });
            else await PaymentTypesModel.create({ uuid: crypto.randomUUID(), name, acr, fiscalization }, { transaction });
            return { status: 200 };
        });
        return res.status(ishod.status).send(ishod.message ? { message: ishod.message } : { ok: true });
    } catch (error) {
        console.log('savePaymentTypeController', error);
        return res.status(500).send({ message: 'Tip plaćanja nije spremljen.' });
    }
};

const deletePaymentTypeController = async (req, res) => {
    const { PaymentTypesModel, PaymentMethodsModel } = req.app.locals.models;
    try {
        const uuid = String(req.body?.body?.uuid || '');
        const koristi = await PaymentMethodsModel.count({ where: { payment_type_uuid: uuid } });
        if (koristi) return res.status(409).send({ message: 'Tip se ne može obrisati jer ga koriste sredstva plaćanja.' });
        const obrisano = await PaymentTypesModel.destroy({ where: { uuid } });
        if (!obrisano) return res.status(404).send({ message: 'Tip plaćanja ne postoji.' });
        return res.send({ ok: true });
    } catch (error) {
        console.log('deletePaymentTypeController', error);
        return res.status(500).send({ message: 'Tip plaćanja nije obrisan.' });
    }
};

module.exports = {
    getPaymentTypesDataController,
    getPaymentTypesAdminController,
    savePaymentTypeController,
    deletePaymentTypeController
}