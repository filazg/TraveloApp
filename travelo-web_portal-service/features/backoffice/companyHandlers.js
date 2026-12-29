const { getCompanyController, updateCompanyController } = require("../../controllers/coreServiceControllers/backofficeServiceControllers.js/companyServiceControllers")

const handleGetCompanyFeature = async(req,res)=>{
    try {
        const companyData = await getCompanyController()
        res.send({
            status:200,
            data:{
                path1:'backofficeData',
                path2:'company',
                data:companyData.data.company
            }
        })
    } catch (error) {

    }
}

const handleUpdateCompanyFeature = async(req,res)=>{
    try {
        const result = await updateCompanyController(req.body)
        // Backoffice odbija neispravan prvi unos (OIB, oznaka) — gateway dalje
        // šalje samo `data`, pa poruka mora biti unutra.
        if (!result || result.status >= 400) {
            return res.send({ status: result?.status || 500, data: { error: result?.data?.message || 'Spremanje podataka o tvrtki nije uspjelo' } })
        }
        const companyData = await getCompanyController()
        res.send({
            status:200,
            data:{
                path1:'backofficeData',
                path2:'company',
                data:companyData.data.company
            }
        })
    } catch (error) {
        console.log('handleUpdateCompanyFeature error:', error?.message || error)
        res.status(500).send({ status:500, data:{ message: error?.message || 'update failed' } })
    }
}

module.exports = {
    handleGetCompanyFeature,
    handleUpdateCompanyFeature,
}
