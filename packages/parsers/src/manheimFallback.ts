import type {NormalizedVehicle} from '@auto-importer/shared'
import {specificationCylinders,specificationFuel,specificationTransmission} from './specNumbers'
import {manufacturerPrefix,sameManufacturer} from './myautoCatalog'
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
const text=(v:unknown)=>typeof v==='string'&&v.trim()&&!/^(?:-+|\?+|unknown|n\/?a|null|undefined)$/i.test(v.trim())?v.trim():undefined
export function manheimLegacyIdentity(vin:unknown,year:unknown,listingId:unknown){return typeof vin==='string'&&/^[A-Z0-9]{5,16}$/.test(vin)&&!/^(?:UNKNOWN|UNAVAILABLE|PENDING|UNDEFINED)$/.test(vin)&&typeof year==='number'&&Number.isInteger(year)&&year>=1886&&year<1981&&typeof listingId==='string'&&!!listingId&&listingId.length<=500}
// Used only after primary identity extraction fails. Rich non-standard titles
// must still corroborate the independently labeled make/model/year and VIN.
export function fallbackManheimIdentity(data:Record<string,unknown>,title:string,vin:string){
  const e=object(data.designatedDescriptionEnrichment),make=text(e.make),model=text(e.model),year=Number(e.year)
  if(data.vin!==vin||e.vin!==vin||!make||!model||!Number.isInteger(year)||year<1886||year>2100||data.year!=null&&Number(data.year)!==year||text(data.make)&&!sameManufacturer(String(data.make),make))return
  const corroborates=(description:string)=>{const header=description.match(/^(\d{4})\s+/),prefix=header&&manufacturerPrefix(description.slice(header[0].length),make);if(!header||Number(header[1])!==year||!prefix)return false;const designation=description.slice(header[0].length+prefix.length);return designation===model||designation.startsWith(model+' ')}
  if(!corroborates(title))return
  const short=text(object(e.manheimStandardDescription).shortDescription)
  if(short&&!corroborates(short))return
  const models=Array.isArray(data.models)?data.models.map(text).filter(Boolean):[]
  if(models.length===1&&models[0]!==model)return
  const trims=[...new Set([text(e.trim),text(data.sourceTrim),...(Array.isArray(data.trims)?data.trims.map(text):[])].filter((s):s is string=>!!s))],trim=trims.length===1?trims[0]:null
  return {original:{manufacturer:make,model,fullModelName:model,baseModel:model,trim,catalogModel:model,evidence:'structured-model' as const},year,shortDescription:short,warnings:[] as string[]}
}
// Field-level supplement only. No identity guessing, mileage parsing, photo work,
// network calls or seller-text execution occurs here.
export function supplementManheim(v:NormalizedVehicle,data:Record<string,unknown>,seller:string){
  const e=object(data.designatedDescriptionEnrichment),p=object(e.powertrain),engine=object(p.engine),body=object(e.bodyDescription)
  if(e.isDecoded!==false&&!manheimLegacyIdentity(v.vin,v.year,v.listingId)&&[v.engineCc,v.cylinders,v.fuel,v.transmission,v.drivetrain,v.body,v.exteriorColor,v.interiorColor].every(x=>x!==undefined))return v
  const singleton=(input:unknown)=>Array.isArray(input)&&input.length===1?text(input[0]):undefined
  v.fuel??=specificationFuel(text(engine.fuelCategory));v.transmission??=specificationTransmission(text(object(p.transmission).type));v.drivetrain??=text(object(p.drivetrain).type)
  v.body??=text(body.primaryBodyStyle);v.exteriorColor??=singleton(e.exteriorColors);v.interiorColor??=singleton(e.interiorColors)
  const sentences=seller.split(/(?<=[.!?])\s+|\n/).filter(Boolean)
  const current=sentences.filter(s=>! /\b(?:original|originally|previous|removed|planned|proposed|used to|would|could|future|optional|spare)\b/i.test(s))
  const installed=current.filter(s=>/\b(?:power comes from|powered by|conversion|equipped with|fitted with|installed|under the hood)\b|^\s*engine(?: size)?\s*:/i.test(s))
  const fuelText=[...installed,...current.filter(s=>/^fuel(?: type)?\s*:/i.test(s))].join('\n')
  if(v.fuel===undefined){const fuels=new Set([...fuelText.matchAll(/\b(?:fuel(?: type)?\s*:\s*|(?:engine|powered by)[^.!?\n]{0,70}\b)(Gasoline|Diesel|Plug-in Hybrid|Hybrid|Electric)\b/gi)].map(m=>m[1].toLowerCase()));if(fuels.size===1){const found=[...fuels][0];v.fuel=['Gasoline','Diesel','Plug-in Hybrid','Hybrid','Electric'].find(x=>x.toLowerCase()===found)}}
  if(v.transmission===undefined){const types=new Set([...current.join('\n').matchAll(/\b(?:transmission\s*:\s*|(?:\d+-speed|gearbox)\s+)(Automatic|Manual|CVT|Tiptronic)\b/gi)].map(m=>m[1].toLowerCase()));if(types.size===1){const found=[...types][0];v.transmission=['Automatic','Manual','CVT','Tiptronic'].find(x=>x.toLowerCase()===found)}}
  const electric=/^(?:electric|battery electric(?: vehicle)?|fully electric|BEV)$/i.test(v.fuel??'')
  if(!electric)v.cylinders??=specificationCylinders(v.fuel,'',engine.cylinderCount)
  if(!seller)return v
  const cc=new Set<number>()
  if(!electric)for(const sentence of installed)for(const match of sentence.matchAll(/(?<![\w.,])(\d+(?:\.\d+)?)\s*-?\s*(liters?|litres?|L|cc|cm³|cm3|cubic inches|CID)\b/gi)){
    const n=Number(match[1]),unit=match[2].toLowerCase(),value=Math.round(n*(unit==='cid'||unit==='cubic inches'?16.387064:unit.startsWith('l')?1000:1))
    if(value>0&&value<=13000)cc.add(value)
  }
  const conflict=(label:string)=>{const message=`${label}: წყაროს ჩანაწერები ერთმანეთს არ ემთხვევა; საჭიროა ხელით გადამოწმება.`;if(!v.warnings.includes(message))v.warnings.push(message)}
  if(cc.size===1){const candidate=[...cc][0];if(v.engineCc===undefined){v.engineCc=candidate;v.raw.engineDisplacement=`${candidate} cc`}else if(v.engineCc!==candidate)conflict('ძრავის მოცულობა')}else if(cc.size>1)conflict('ძრავის მოცულობა')
  if(!electric){const counts=new Set(installed.map(s=>specificationCylinders(v.fuel,'',s)).filter((n):n is number=>n!==undefined));if(counts.size===1){const candidate=[...counts][0];if(v.cylinders===undefined)v.cylinders=candidate;else if(v.cylinders!==candidate)conflict('ცილინდრები')}}
  const escaped=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const header=new RegExp('^'+escaped(`${v.year} ${v.make} ${v.original.baseModel??v.model}`)+'\\b','i')
  const bodies=new Set<string>()
  for(const sentence of current){
    const explicit=sentence.match(/\bbody(?: style| type)?\s*:\s*(Coupe|Sedan|Convertible|Hatchback|Wagon|SUV|Pickup|Van)\b/i)?.[1]
    const own=header.test(sentence)?sentence.match(/\b(Coupe|Sedan|Convertible|Hatchback|Wagon|SUV|Pickup|Van)\b/i)?.[1]:undefined
    const found=explicit??own;if(found)bodies.add(found.toLowerCase())
  }
  if(bodies.size===1){const candidate=[...bodies][0].replace(/^./,c=>c.toUpperCase());if(!v.body)v.body=candidate;else if(v.body.toLowerCase()!==candidate.toLowerCase())conflict('ძარის ტიპი')}else if(bodies.size>1)conflict('ძარის ტიპი')
  if(v.engineCc!==undefined&&v.raw.engineDisplacement===undefined)v.raw.engineDisplacement=`${v.engineCc} cc`
  return v
}
