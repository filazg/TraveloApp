const { readConfig } = require("../config/configResolver");

// Domena kolačića prijave portala ovisi o okolini (test: bookingtest.krilo.hr).
// Na produkciji se zadaje kroz env AUTH_COOKIE_DOMAIN, pa .prod.json ne treba
// mijenjati kad se domena odluči ili promijeni.
const getMainServicesConfig = async (req, res) => {
    try {
        const config = await readConfig("services_configs");
        const services = JSON.parse(JSON.stringify(config.main_services || {}));
        if (process.env.AUTH_COOKIE_DOMAIN && services.auth) services.auth.domain = process.env.AUTH_COOKIE_DOMAIN;
        res.send({ status: 200, data: { services } });
    } catch (error) {
        console.log("getMainServicesConfig error:", error?.message || error);
        res.status(500).send({ status: 500, error: "failed to read services config" });
    }
};
const getChannelServicesConfig = async (req, res) => {
    try {
        const config = await readConfig("services_configs");
        res.send({ status: 200, data: { services: config.channel_services } });
    } catch (error) {
        console.log("getChannelServicesConfig error:", error?.message || error);
        res.status(500).send({ status: 500, error: "failed to read services config" });
    }
};
const getCoreServicesConfig = async (req, res) => {
    try {
        const config = await readConfig("services_configs");
        res.send({ status: 200, data: { services: config.core_services } });
    } catch (error) {
        console.log("getCoreServicesConfig error:", error?.message || error);
        res.status(500).send({ status: 500, error: "failed to read services config" });
    }
};

module.exports = { getMainServicesConfig, getChannelServicesConfig, getCoreServicesConfig };
