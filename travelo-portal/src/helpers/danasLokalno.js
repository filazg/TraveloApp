// Današnji datum kao YYYY-MM-DD po lokalnom vremenu. `toISOString()` daje UTC,
// pa bi prvi sat iza ponoći (ljeti dva) vratio jučerašnji dan.
export const danasLokalno = (d = new Date()) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
