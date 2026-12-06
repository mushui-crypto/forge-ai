/** CDP Windows VK values and OS-native codes are separate contracts. */
export function fixtureKeyParams(code,platform=process.platform){
 const keys={Enter:{key:'Enter',windows:13,mac:36},Space:{key:' ',windows:32,mac:49}}
 const key=keys[code]
 if(!key)throw new TypeError(`Unsupported fixture key: ${code}`)
 const params={key:key.key,code,windowsVirtualKeyCode:key.windows}
 if(platform==='darwin')params.nativeVirtualKeyCode=key.mac
 else if(platform==='win32')params.nativeVirtualKeyCode=key.windows
 return params
}
