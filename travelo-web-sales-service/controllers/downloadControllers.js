const path = require('path')

// Upute koje izradjivac stranice dobiva s /web_page_documentations.
//
// Datoteka se mijenja sa svakim izdanjem uputa, pa naziv stoji ovdje na jednom
// mjestu; endpoint ostaje isti da se ne mijenja ono sto je vec dano vani.
const UPUTE = 'TraveloAPP-Web-Page-API-upute-1.2.pdf'
const UPUTE_EN = 'TraveloAPP-Web-Page-API-manual-1.2-EN.pdf'

const downloadWebPageApiDocumentation = async (req, res) => {
    try {
        // ?lang=en daje engleske upute; bez parametra ostaju hrvatske kao do sada.
        const datoteka = String(req.query?.lang || '').toLowerCase() === 'en' ? UPUTE_EN : UPUTE
        res.sendFile(path.join(__dirname, '../downloadDoc/', datoteka))
    } catch (error) {
        console.log('ERROR', error)
        res.send({
            status: 500
        })
    }
}

module.exports = {
    downloadWebPageApiDocumentation
}
