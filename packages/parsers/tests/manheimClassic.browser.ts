import {TransferManager} from '../../../apps/extension/src/background/transfers'
import {IndexedPhotoStore} from '../../../apps/extension/src/photos/store'
import {parseSearchManheim,searchManheimRoute,inspectSearchManheimSelection} from '../src/searchManheim'
import {supplementManheim} from '../src/manheimFallback'
import {assertNormalizedVehicle} from '../src/validation'
import {myautoFields,vehicleDescription,fillMyautoForm} from '../src/myauto'
import {VehiclePreparation} from '../../../apps/extension/src/content/preparation'
import {searchManheimAdapter} from '../../../apps/extension/src/content/sourceAdapters'
import {watchRegularManheim} from '../../../apps/extension/src/content/regularManheim'
import type {ExtensionApi} from '../../../apps/extension/src/services/extensionApi'
export async function runManheimClassicTests(check:(v:unknown,label:string)=>void){
 const html=await(await fetch('/packages/parsers/tests/fixtures/manheim-classic.html')).text()
 const frame=document.createElement('iframe');document.body.append(frame);const doc=frame.contentDocument!
 const load=()=>{doc.open();doc.write(html);doc.close()}
 const url='https://search.manheim.com/results#/details/194376S000001/OVE'
 const fail=(fn:()=>unknown)=>{try{fn();return false}catch{return true}}
 const data=()=>JSON.parse(doc.querySelector('.StockWaveInfo')!.textContent!)
 const change=(fn:(d:Record<string,any>)=>void)=>{const d=data();fn(d);doc.querySelector('.StockWaveInfo')!.textContent=JSON.stringify(d)}
 try{
  load();const v=parseSearchManheim(doc,url);assertNormalizedVehicle(v)
  check(searchManheimRoute(url)===v.vin&&v.vin.length===13,'Manheim classic: exact short hash identifier survives without padding or decoding')
  check(v.make==='Chevrolet'&&v.model==='Corvette'&&v.year===1966&&v.engineCc===6200&&v.cylinders===8&&v.fuel==='Gasoline'&&v.transmission==='Automatic'&&v.drivetrain==='RWD'&&v.body==='Coupe'&&v.doorCount===2&&v.exteriorColor==='Silver'&&v.interiorColor==='Burgundy','Manheim classic snapshot: structured identity and explicit installed engine/body recover all supplied fields')
  check(v.mileage?.value===731&&v.mileage.unit==='mi','Manheim classic: structured 731 miles wins over donor 11000/restoration 700 miles')
  check(!vehicleDescription(v).includes(v.vin)&&!v.price&&myautoFields(v).find(x=>x.field==='vin')?.value===v.vin,'Manheim classic: dedicated VIN mapping retained; no auction price or public VIN')
  for(const source of ['Manheim24','Manheim24Search','EdgePipeline'])check(fail(()=>assertNormalizedVehicle({...v,source})),'Manheim legacy exception cannot weaken '+source+' identity rules')
  const api={runtime:{sendMessage:async()=>({ok:true,value:true})}} as unknown as ExtensionApi
  const preparation=new VehiclePreparation(doc,api,()=>url,searchManheimAdapter)
  try{const a=await preparation.resolve(),b=await preparation.resolve();check(a.preparationId===b.preparationId&&b.vehicle.engineCc===6200,'Manheim classic: cached preparation reused on click; no separate fallback job')}finally{preparation.dispose()}
  const memory:Record<string,unknown>={},sender={id:'classic-transfer-test',tab:{id:927,url},documentId:'classic-source-test'}
  let opens=0
  const transferApi={runtime:{id:sender.id,onMessage:{addListener(){}},sendMessage:async(message:unknown)=>({ok:true,value:await manager.handle(message as Record<string,unknown>,sender)})},storage:{session:{get:async(key:string|null)=>structuredClone(key===null?memory:{[key]:memory[key]}),set:async(values:Record<string,unknown>)=>{Object.assign(memory,structuredClone(values))},remove:async(key:string)=>{delete memory[key]}}},tabs:{query:async()=>[sender.tab],create:async()=>({id:++opens+930}),sendMessage:async(_tab:number,message:unknown)=>{const type=(message as {type:string}).type;if(type==='MANHEIM_RESOLVE')return {ok:true,vehicle:parseSearchManheim(doc,url),preparationId:crypto.randomUUID()};if(type==='MANHEIM_VERIFY')return {ok:true,verified:true};return {ok:true,vehicle:parseSearchManheim(doc,url)}}}} as unknown as ExtensionApi
  const store=new IndexedPhotoStore(),manager=new TransferManager(transferApi,store)
  const job=await manager.begin(sender),claimed=await manager.handle({type:'TRANSFER_CLAIM',protocol:1},{id:sender.id,tab:{id:job.destinationTabId,url:'https://myauto.ge/ka/add'},documentId:'classic-destination-test'}) as typeof job
  check(opens===1&&claimed.vehicle.vin===v.vin&&claimed.vehicle.engineCc===6200&&claimed.vehicle.mileage?.value===731,'Manheim legacy payload survives background persistence, destination navigation and claim')
  const target=document.createElement('iframe');document.body.append(target)
  try{const form=target.contentDocument!;form.body.innerHTML='<input name="primaryFeatures.vinCode"><input name="primaryFeatures.mileage"><input name="primaryFeatures.customModel"><span data-testid="single-select-value-primaryFeatures.mileageType">მილი</span><textarea data-testid="description-textarea">ხელით დაწერილი</textarea><input name="sale.price" value="12345">';const results=await fillMyautoForm(form,claimed.vehicle,{dropdownTimeoutMs:1});check(form.querySelector<HTMLInputElement>('[name="primaryFeatures.vinCode"]')!.value===v.vin&&form.querySelector<HTMLInputElement>('[name="primaryFeatures.mileage"]')!.value==='731'&&form.querySelector('textarea')!.value==='ხელით დაწერილი'&&form.querySelector<HTMLInputElement>('[name="sale.price"]')!.value==='12345'&&results.some(r=>r.key==='year'&&!r.persisted),'Manheim legacy destination fills independent fields while unsupported year is unresolved; description and manual price untouched')}finally{target.remove();await manager.tabClosed(job.destinationTabId!)}
  let mounted=0;const stop=watchRegularManheim(doc,searchManheimAdapter,()=>{mounted++;return()=>{}},()=>url);check(mounted===1,'Manheim classic: existing route watcher activates the source');stop()
  for(const [note,expected] of [['Power comes from a 6.2L LS3 V8 engine.',6200],['Powered by a 5.0L Coyote V8 engine.',5000],['Installed engine: 350 cubic inches.',5735],['Installed engine: 427 CID.',6997],['Installed engine: 5700 cc.',5700],['Powered by a 3.0-liter engine.',3000]] as const){load();change(d=>{d.comments=note});check(parseSearchManheim(doc,url).engineCc===expected,'Manheim installed displacement units: '+expected+' cc')}
  load();change(d=>{d.comments='Original engine was 5.0L. Power comes from an installed 6.2L V8 engine.'});check(parseSearchManheim(doc,url).engineCc===6200,'Manheim fallback ignores historical engine specifications')
  load();change(d=>{d.comments='Power comes from an engine described as 5.0L or 6.2L V8.'});const ambiguous=parseSearchManheim(doc,url);check(ambiguous.engineCc===undefined&&ambiguous.warnings.length>0,'Manheim ambiguous installed engine left unresolved with a warning')
  for(const note of ['The donor engine was a 5.0L V8 engine.','A future installed engine could be 6.2L.','500 hp LS3 6L80 transmission, 11000 donor engine miles.']){load();change(d=>{d.comments=note});check(parseSearchManheim(doc,url).engineCc===undefined,'Manheim fallback does not infer installed displacement from historical, hypothetical or unrelated numbers')}
  load();change(d=>{d.engineDisplacement='5.7L'});const conflict=parseSearchManheim(doc,url);check(conflict.engineCc===5700&&conflict.warnings.some(x=>x.includes('ძრავის მოცულობა')),'Manheim structured engine preserved and conflicting seller specification reported')
  for(const fuel of ['Gasoline','Diesel','Hybrid','Plug-in Hybrid','Electric']){load();change(d=>{d.engineFuelType=fuel;d.designatedDescriptionEnrichment.powertrain.engine.fuelCategory=fuel});const next=parseSearchManheim(doc,url);check(next.fuel===fuel&&(fuel!=='Electric'||next.engineCc===undefined&&next.cylinders===undefined),'Manheim fallback fuel contract: '+fuel)}
  load();change(d=>{d.odometer=0});doc.querySelector('[data-testid="vdp-decription-info"]')!.textContent='0 miles';check(parseSearchManheim(doc,url).mileage?.value===0,'Manheim classic: explicit zero odometer preserved')
  load();change(d=>{d.comments='';d.engineType=null;d.engineFuelType=null;d.transmission=null;d.driveTrain=null;d.designatedDescriptionEnrichment.powertrain={};d.designatedDescriptionEnrichment.exteriorColors=[];d.designatedDescriptionEnrichment.interiorColors=[]});const missing=parseSearchManheim(doc,url);assertNormalizedVehicle(missing);check(missing.engineCc===undefined&&missing.cylinders===undefined&&missing.body===undefined,'Manheim classic: missing optional specifications do not block payload')
  load();doc.querySelector('[data-testid="vdp-title-text"]')!.textContent='1966 Chevrolet Corvette Stingray Coupe Pro Touring Resto-Mod';check(parseSearchManheim(doc,url).model==='Corvette','Manheim unsupported rich title falls back to corroborated structured model without guessing trim')
  doc.querySelector('[data-testid="vdp-title-text"]')!.textContent='1966 Chevrolet Camaro';check(fail(()=>parseSearchManheim(doc,url)),'Manheim fallback rejects a conflicting vehicle title')
  load();change(d=>{d.vin='194376S000002'});check(fail(()=>inspectSearchManheimSelection(doc,url)),'Manheim classic: conflicting source identity blocks stale listing')
  load();change(d=>{d.year='2006';d.designatedDescriptionEnrichment.year=2006});check(fail(()=>parseSearchManheim(doc,url)),'Manheim short VIN exception requires independently verified classic year')
  const complete={...structuredClone(v),vin:'1HGCM82633A004352',year:2020,engineCc:6200,cylinders:8,fuel:'Gasoline',transmission:'Automatic',drivetrain:'RWD',body:'Coupe',exteriorColor:'Silver',interiorColor:'Burgundy'}
  const unchanged=JSON.stringify(complete);supplementManheim(complete,{},'Power comes from a 5.0L engine.');check(JSON.stringify(complete)===unchanged,'Manheim complete modern extraction keeps fallback inactive and output unchanged')
  const second=document.createElement('iframe');document.body.append(second);try{const other=second.contentDocument!;other.open();other.write(html.replaceAll('194376S000001','194376S000003').replaceAll('classic-fixture-listing','other-classic-listing'));other.close();const b=parseSearchManheim(other,url.replace('194376S000001','194376S000003'));load();const a=parseSearchManheim(doc,url);check(a.vin!==b.vin&&a.listingId!==b.listingId&&a.mileage?.value===731,'Manheim classic: simultaneous source documents preserve independent identity/data')}finally{second.remove()}
 }finally{frame.remove()}
}
