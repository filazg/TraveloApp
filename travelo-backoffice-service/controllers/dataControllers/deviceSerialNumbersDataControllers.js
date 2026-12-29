const { DEVICE_MODELS, modelRequiresSerial } = require("../../helpers/deviceModels");

// Popis modela uređaja — fiksan, iz koda. Portal ga koristi za dropdown "Model".
const getDeviceModelsDataController = async (req, res) => {
    res.send({
        status: 200,
        data: {
            device_models: DEVICE_MODELS
        }
    });
};

// Serijski brojevi iz zalihe. ?model=SUNMI_V2 filtrira po modelu,
// ?only_free=1 vraća samo nedodijeljene (billing_device_uuid IS NULL).
// ?include=<sn> uvijek uključi taj SN, da kod uređivanja uređaja
// već dodijeljeni broj ne nestane iz dropdowna.
const getDeviceSerialNumbersDataController = async (req, res) => {
    const { DeviceSerialNumbersModel } = req.app.locals.models;
    try {
        const where = { is_active: true };
        if (req.query.model) where.model = req.query.model;

        const all = await DeviceSerialNumbersModel.findAll({
            where,
            attributes: { exclude: ['createdAt', 'updatedAt'] },
            order: [["serial_number", "ASC"]],
        });

        const onlyFree = req.query.only_free === '1' || req.query.only_free === 'true';
        const include = req.query.include || null;
        const rows = onlyFree
            ? all.filter((r) => !r.billing_device_uuid || r.serial_number === include)
            : all;

        res.send({
            status: 200,
            data: {
                device_serial_numbers: rows
            }
        });
    } catch (error) {
        console.log(error);
        res.send({ status: 500, data: { error } });
    }
};

// Sistem → Serijski brojevi: cijela zaliha (i neaktivni) i modeli koji je vode.
const getDeviceSerialNumbersAdminController = async (req, res) => {
    const { DeviceSerialNumbersModel } = req.app.locals.models;
    try {
        const rows = await DeviceSerialNumbersModel.findAll({
            attributes: { exclude: ['updatedAt'] },
            order: [['id', 'DESC']],
        });
        return res.send({
            device_serial_numbers: rows,
            device_models: DEVICE_MODELS.filter((m) => m.has_serial_numbers),
        });
    } catch (error) {
        console.log('getDeviceSerialNumbersAdminController', error);
        return res.status(500).send({ message: 'Serijski brojevi nisu dohvaćeni.' });
    }
};

const zauzet = (sn) => ({
    status: 409,
    message: `Serijski broj je dodijeljen uređaju „${sn.billing_device_name || sn.billing_device_uuid}". Prvo ga promijenite na naplatnom uređaju.`,
});

// Uparivanje traži točno isti SN kakav javlja uređaj, pa se razmaci (npr. iz
// skenera ili kopiranja) miču, a slova su uvijek velika.
const saveDeviceSerialNumberController = async (req, res) => {
    const { DeviceSerialNumbersModel } = req.app.locals.models;
    try {
        const b = req.body?.body || {};
        const serial_number = String(b.serial_number || '').replace(/\s+/g, '').toUpperCase();
        const model = String(b.model || '');
        const description = String(b.description || '').trim() || null;
        const is_active = !(b.is_active === false || b.is_active === 'false');
        if (!modelRequiresSerial(model)) return res.status(400).send({ message: 'Odaberite model uređaja.' });
        if (!/^[A-Z0-9-]{4,50}$/.test(serial_number)) {
            return res.status(400).send({ message: 'Serijski broj smije imati samo slova, brojke i crticu (najmanje 4 znaka).' });
        }

        const ishod = await DeviceSerialNumbersModel.sequelize.transaction(async (transaction) => {
            // Zaključan redak: SN se u istom trenutku može dodijeliti uređaju.
            const postojeci = b.uuid
                ? await DeviceSerialNumbersModel.findOne({ where: { uuid: b.uuid }, transaction, lock: transaction.LOCK.UPDATE })
                : null;
            if (b.uuid && !postojeci) return { status: 404, message: 'Serijski broj ne postoji.' };
            if (postojeci?.billing_device_uuid) {
                // Dodijeljenom se smije mijenjati samo opis.
                const isti = postojeci.serial_number.toUpperCase() === serial_number
                    && postojeci.model === model && postojeci.is_active === is_active;
                if (!isti) return zauzet(postojeci);
                await postojeci.update({ description }, { transaction });
                return { status: 200 };
            }
            if (postojeci) await postojeci.update({ serial_number, model, description, is_active }, { transaction });
            else await DeviceSerialNumbersModel.create({ uuid: crypto.randomUUID(), serial_number, model, description, is_active }, { transaction });
            return { status: 200 };
        });
        return res.status(ishod.status).send(ishod.message ? { message: ishod.message } : { ok: true });
    } catch (error) {
        if (error?.name === 'SequelizeUniqueConstraintError') {
            return res.status(409).send({ message: 'Taj serijski broj je već upisan.' });
        }
        console.log('saveDeviceSerialNumberController', error);
        return res.status(500).send({ message: 'Serijski broj nije spremljen.' });
    }
};

const deleteDeviceSerialNumberController = async (req, res) => {
    const { DeviceSerialNumbersModel } = req.app.locals.models;
    try {
        const uuid = String(req.body?.body?.uuid || '');
        const obrisano = await DeviceSerialNumbersModel.destroy({ where: { uuid, billing_device_uuid: null } });
        if (obrisano) return res.send({ ok: true });
        const sn = await DeviceSerialNumbersModel.findOne({ where: { uuid } });
        const { status, message } = sn ? zauzet(sn) : { status: 404, message: 'Serijski broj ne postoji.' };
        return res.status(status).send({ message });
    } catch (error) {
        console.log('deleteDeviceSerialNumberController', error);
        return res.status(500).send({ message: 'Serijski broj nije obrisan.' });
    }
};

module.exports = {
    getDeviceModelsDataController,
    getDeviceSerialNumbersDataController,
    getDeviceSerialNumbersAdminController,
    saveDeviceSerialNumberController,
    deleteDeviceSerialNumberController,
};
