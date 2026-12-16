const fs=require("fs"),path=require("path");
const F=path.join(__dirname,"data","DISABLED");
const isDisabled=()=>fs.existsSync(F);
const disable=(r)=>fs.writeFileSync(F,new Date().toISOString()+" "+r+"\n");
const clear=()=>{try{fs.unlinkSync(F)}catch{}};
module.exports={isDisabled,disable,clear,file:F};
if(require.main===module){const [c,...a]=process.argv.slice(2);if(c==="disable")disable(a.join(" ")||"manual");else if(c==="clear")clear();console.log(isDisabled()?"DISABLED: "+fs.readFileSync(F,"utf8").trim():"OK");}
