// One pass can expose a new tag (`<scr<b>ipt>`), so strip until the text is stable.
function stripTags(html: string): string {
 let text = html
 let previous: string
 do {
  previous = text
  text = text
   .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'')
   .replace(/<br\s*\/?>/gi,'\n')
   .replace(/<\/(p|div|li|h[1-6])\s*>/gi,'\n')
   .replace(/<[^<>]*>/g,'')
 } while (text !== previous)
 return text
}

// The accents, fractions and signs an editor writes by name, in the order of their characters from U+00A1 to U+00FF.
const latin = `iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14
 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute
 Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml
 igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml`.split(/\s+/)
const entities = new Map(Object.entries({ amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',
 ...Object.fromEntries(latin.map((name,index) => [name,String.fromCharCode(161+index)])),
 ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',sbquo:'‚',ldquo:'“',rdquo:'”',bdquo:'„',bull:'•',hellip:'…',prime:'′',Prime:'″',euro:'€',trade:'™',minus:'−',ensp:' ',emsp:' ',thinsp:' ',zwnj:'',zwj:'',OElig:'Œ',oelig:'œ',Scaron:'Š',scaron:'š',hearts:'♥' }))

// Shopify stores rich descriptions. The first release's listings are plain
// text: retain source HTML in custody, strip formatting for the product value.
export function plainDescription(html: string): string {
 return stripTags(html)
  .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+[0-9]*);/gi, (match,code:string) => {
   if(code[0]!=='#')return entities.get(code)??entities.get(code.toLowerCase())??match
   const point=code[1].toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1))
   return point>0&&point<=0x10ffff&&!(point>=0xd800&&point<=0xdfff)?String.fromCodePoint(point):''
  }).trim()
}
