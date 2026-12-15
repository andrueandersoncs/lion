import {chromium} from "playwright"
import {pathToFileURL} from "node:url"
import {strict as assert} from "node:assert"
const browser=await chromium.launch({headless:true})
try{
for(const width of [390,1280]){
 const page=await browser.newPage({viewport:{width,height:850}})
 const errors=[]
 page.on("pageerror",e=>errors.push(String(e)))
 await page.goto(pathToFileURL(import.meta.dir+"/catalog.html").href)
 assert.match(await page.locator("#count").textContent(),/255 entries/)
 await page.click('#next')
 assert.match(await page.locator("#count").textContent(),/25–48/)
 await page.click("#clear")
 assert.match(await page.locator("#count").textContent(),/1668 entries/)
 for(const [area,q,name] of [["Library","array/reduce","array/reduce"],["Systems","sampling","Shadow"],["Workloads","win-move","win-move"],["JS exports","createSession","createSession"],["Atlas","Functional Core","Functional Core"],["Grid expressions","aggregate of a list","aggregate of a list"]]){
  await page.selectOption("#scope",area);await page.fill("#q",q)
  assert((await page.locator("article h2").allTextContents()).some(x=>x.includes(name)),area)
  if(await page.locator('article summary').count())await page.locator("article summary").first().click()
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),area)
 }
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({width,searches:6,overflows:0,errors}))
 await page.close()
}
}finally{await browser.close()}
