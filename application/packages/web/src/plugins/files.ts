// Every file of Settings > Plugins on plugins.privacynotes.app, pinned by
// SHA-256. The app checks each file against this list before it keeps or
// loads it, and the upload job (.github/workflows/plugin-upload.yml, through
// tools/plugin-files/fetch.mjs) fails unless the bytes it would upload match
// it. So the host only ever holds the bytes the app expects.
//
// `path` is the file's key under the host root: `<folder>/<stem>-<sha12>.<ext>`,
// where sha12 is the start of `sha256`. A name is never reused. A `.zst` file
// is kept as downloaded; `rawBytes` and `rawSha256` describe it after unzstd.
// Translate: `directions` holds one list per direction (Firefox language
// codes), and a vocabulary that both directions share is in both lists.
//
// No imports, so Node can load this file with type stripping.
// Smart connections keeps its own list, MEANING_FILES in onDeviceAi.ts.
// Spec: docs/internal/specs/plugins-files.md (sections 1 and 3)
export const PLUGIN_FILES = {
  runtime: [
    { path: 'runtime/ort-wasm-simd-threaded-4b884c203b0f.wasm', bytes: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' },
  ],
  ocr: [
    { path: 'ocr/ppocrv6-small-det-d73e0058b7a8.onnx', bytes: 9_880_512, sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e' },
    { path: 'ocr/ppocrv6-small-rec-5435fd747c9e.onnx', bytes: 21_159_378, sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634' },
    { path: 'ocr/ppocrv6-small-rec-dict-b5f2bfe2bdd9.txt', bytes: 74_947, sha256: 'b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d' },
    { path: 'ocr/ppocrv5-eslav-rec-b3018ef2b09a.onnx', bytes: 7_887_627, sha256: 'b3018ef2b09a0250b6e0c8e871c927098363e5fd4df890cc68e8358eb0aaf1bd' },
    { path: 'ocr/ppocrv5-eslav-rec-dict-3e95f1581557.txt', bytes: 1_663, sha256: '3e95f1581557162870cacdba5af91a4c6be2890710d395b0c3c7578e7ee5e6eb' },
    { path: 'ocr/ppocrv5-arabic-rec-799113ebf267.onnx', bytes: 7_998_947, sha256: '799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110' },
    { path: 'ocr/ppocrv5-arabic-rec-dict-7f92f7dbb9b7.txt', bytes: 2_369, sha256: '7f92f7dbb9b75a4787a83bfb4f6d14a8ab515525130c9d40a9036f61cf6999e9' },
    { path: 'ocr/ppocrv5-th-rec-27618be66018.onnx', bytes: 7_891_015, sha256: '27618be66018f8598ac0a526a593f9f1cebf794e7eded93428e8fb016e537f5f' },
    { path: 'ocr/ppocrv5-th-rec-dict-57f5406f94bb.txt', bytes: 1_767, sha256: '57f5406f94bb6688fb7077f7be65f08bbd71cecf48c01ea26c522cb5c4836b7a' },
    { path: 'ocr/ppocrv5-korean-rec-92f0b7785e64.onnx', bytes: 13_418_787, sha256: '92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08' },
    { path: 'ocr/ppocrv5-korean-rec-dict-a88071c68c01.txt', bytes: 47_451, sha256: 'a88071c68c01707489baa79ebe0405b7beb5cca229f4fc94cc3ef992328802d7' },
  ],
  translate: {
    engine: [
      { path: 'translate/bergamot-engine-327fcfc7b7e9.wasm.zst', bytes: 1_211_955, sha256: '327fcfc7b7e9d95f6fa0844ebf899cfc05469872ef02d3aef5783182839a6255', rawBytes: 4_960_506, rawSha256: 'f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926' },
    ],
    directions: {
      'en-de': [
        { path: 'translate/model-en-de-db0fa25f3767.bin.zst', bytes: 22_461_496, sha256: 'db0fa25f3767efdf913ad7d213adf51702a87fb9b07f5e6c64fc4dc13c2eb2cf', rawBytes: 31_561_787, rawSha256: '8df29d9494d19f47fd5d97c6a73474c6f657e9f81c1a607c431d02befdf3810f' },
        { path: 'translate/lex-en-de-a483b34d541d.bin.zst', bytes: 1_696_246, sha256: 'a483b34d541dc8d4097cbfafbb188d68ee54d68368b96ed2e3d1e16bcfad40aa', rawBytes: 4_347_672, rawSha256: '7ed39f1cffbd68a27ddf05bbfe068de2060f1d7e69f1a20e27ae923551dd7393' },
        { path: 'translate/vocab-en-de-688bd61fce9f.spm.zst', bytes: 352_776, sha256: '688bd61fce9ff1a1f93b81f0f039f9a850a3f345b0a82e044a743ff48b71ffbc', rawBytes: 810_073, rawSha256: '69f730becafa48e3bb2c244eab66456877c08959a02f2bd5519b5a3088b62f9c' },
      ],
      'de-en': [
        { path: 'translate/model-de-en-1a1d3db174f2.bin.zst', bytes: 21_611_407, sha256: '1a1d3db174f2e555a2d5d11abc303cc839a84dace2de1dcc46d65e3a217d3a7c', rawBytes: 31_561_787, rawSha256: '3e6f7c2c2425d10824797270b382bee718ff34af2cab9308841c82ca46dc6f20' },
        { path: 'translate/lex-de-en-a308bd1cae2b.bin.zst', bytes: 1_953_706, sha256: 'a308bd1cae2bf372a352d2e37b9ba286616d2cf386d14bdf848b54f8eb1d7408', rawBytes: 4_945_796, rawSha256: '113b98460468360cca68c042e1cddf49c4e1931cbb975ed04349c9a3bd607010' },
        { path: 'translate/vocab-en-de-688bd61fce9f.spm.zst', bytes: 352_776, sha256: '688bd61fce9ff1a1f93b81f0f039f9a850a3f345b0a82e044a743ff48b71ffbc', rawBytes: 810_073, rawSha256: '69f730becafa48e3bb2c244eab66456877c08959a02f2bd5519b5a3088b62f9c' },
      ],
      'en-fr': [
        { path: 'translate/model-en-fr-98c229b4f356.bin.zst', bytes: 22_542_574, sha256: '98c229b4f356565fec4cd9ba9374b1fa0216965addeef7ca250d4a3ed4a396eb', rawBytes: 31_561_787, rawSha256: '6322e296d4fecfe395a8d5723da4ec37ecbe6d7613bb1dfcf4b28e2a47498b68' },
        { path: 'translate/lex-en-fr-371c84ca05d5.bin.zst', bytes: 1_703_263, sha256: '371c84ca05d528013638c4c19c24fb12a15cbe9208239e599498539467a0436e', rawBytes: 4_372_936, rawSha256: '2585ed98d3af0bc949865aedeb390493d591f56870814376e73e4144c41ed059' },
        { path: 'translate/vocab-en-fr-61c982758a3e.spm.zst', bytes: 348_946, sha256: '61c982758a3e7dc880a8dbc11aaf0fb04a1e4f5d2d7a36ee11bc419323f2ca80', rawBytes: 814_404, rawSha256: '783abf3abe075afdf8d85d233994bef2c3a064e935ab1bed946820aff6ac002a' },
      ],
      'fr-en': [
        { path: 'translate/model-fr-en-aba908645fa8.bin.zst', bytes: 22_712_124, sha256: 'aba908645fa802706cf9ab0bcbf95a6b1ff1281e65402c9225893c923bd73f9a', rawBytes: 31_561_787, rawSha256: '15f997bc0d13808b0b0fbd0786e684a3c8a52adcd8071844b76123fdacbf2b90' },
        { path: 'translate/lex-fr-en-97d54df5179b.bin.zst', bytes: 1_959_170, sha256: '97d54df5179b2c7909eb075367765829f6a17ac2304ba3dba28accff09fe26e2', rawBytes: 4_824_120, rawSha256: '87c6752ea908f5f0347c10ac0cf7d80d9c2f4f20c81c90168f3e8230b56d4440' },
        { path: 'translate/vocab-en-fr-61c982758a3e.spm.zst', bytes: 348_946, sha256: '61c982758a3e7dc880a8dbc11aaf0fb04a1e4f5d2d7a36ee11bc419323f2ca80', rawBytes: 814_404, rawSha256: '783abf3abe075afdf8d85d233994bef2c3a064e935ab1bed946820aff6ac002a' },
      ],
      'en-it': [
        { path: 'translate/model-en-it-ed0580da44b9.bin.zst', bytes: 23_600_729, sha256: 'ed0580da44b91afd665956959d893c02e16e27240542799a524a3041c523ca17', rawBytes: 31_561_787, rawSha256: '248f47568788ecc351da7e5e07064d4153b4f71e011364ae2c931ffeec4d1cc2' },
        { path: 'translate/lex-en-it-a97b81e39392.bin.zst', bytes: 1_646_871, sha256: 'a97b81e39392c07084f3e8340f119e31ae10529634dd0ad6bad1f945d94bb4c7', rawBytes: 4_133_192, rawSha256: '8b21914804625b2777dae7fdb636eb78f02a3eb8b7bceaa50f29ac740961da93' },
        { path: 'translate/vocab-en-it-ad75fd13305e.spm.zst', bytes: 346_942, sha256: 'ad75fd13305e6dc6ec6cc95e43fbb3cb2fe8b7ea60332f195785541325555db8', rawBytes: 812_724, rawSha256: '3ef0211d4ae6db21440892f180f2019fe2bfc110a330ffa9d2eca9665e4f2bc5' },
      ],
      'it-en': [
        { path: 'translate/model-it-en-5d3d5a8c463c.bin.zst', bytes: 22_858_815, sha256: '5d3d5a8c463cd9f3a35d99d72165281f66c4637d5297c15418fe1e7cda49856a', rawBytes: 31_561_787, rawSha256: '21b70978ce2f3b4da7a06b5de86a09abe3acd30b9eee1b2ebb3582b9bad790bf' },
        { path: 'translate/lex-it-en-b5855a724527.bin.zst', bytes: 1_878_098, sha256: 'b5855a724527cb0a41dbe0b83de9682a389dab2300904ab84c2a12f4e9056c2e', rawBytes: 4_713_616, rawSha256: '0700d6d70b30490e68ff9deca0b45b80310745b491855bde3a13e1692d0cbce1' },
        { path: 'translate/vocab-en-it-ad75fd13305e.spm.zst', bytes: 346_942, sha256: 'ad75fd13305e6dc6ec6cc95e43fbb3cb2fe8b7ea60332f195785541325555db8', rawBytes: 812_724, rawSha256: '3ef0211d4ae6db21440892f180f2019fe2bfc110a330ffa9d2eca9665e4f2bc5' },
      ],
      'en-es': [
        { path: 'translate/model-en-es-ce7ba731d335.bin.zst', bytes: 22_085_725, sha256: 'ce7ba731d3352d7e595d96ed4fac513744568eaf9a271daf90b5fa8fa33b195d', rawBytes: 31_561_787, rawSha256: '3b1c399511c01c84c36fae5c0524df44096288efdc8236e182b5c97d7ad2244c' },
        { path: 'translate/lex-en-es-0dd2945dc8a5.bin.zst', bytes: 1_687_731, sha256: '0dd2945dc8a5bbccad6fb1e1dfce137d363de839f4492cab717f60f1f38c09e6', rawBytes: 4_198_436, rawSha256: '7d51237c0a07027dcd61643cfbbb0f8c48597d19907ef53d2cae9d6bec2cf25c' },
        { path: 'translate/vocab-en-es-76b9ef220b22.spm.zst', bytes: 348_996, sha256: '76b9ef220b22cec379f097852ca6312cabf065d5ddfb05149d5af31aa050ec22', rawBytes: 816_054, rawSha256: '5ae254fa9b15aa182e70fd2a6186b1333c63a29a48043a9224c6aa4fcac058ad' },
      ],
      'es-en': [
        { path: 'translate/model-es-en-7d1a512f3d3c.bin.zst', bytes: 22_849_210, sha256: '7d1a512f3d3c420a0d87e52dccf6c83bf7eba7f4c54608824d3f86b757993a3e', rawBytes: 31_561_787, rawSha256: '4aed7734152ae0045d1a69ae49c86cfda18f53c61f90e95e1d1de1c7c7c3b033' },
        { path: 'translate/lex-es-en-5c3aae52d8fd.bin.zst', bytes: 1_880_457, sha256: '5c3aae52d8fddeb2e09098171cdecf059ea453474633edcebc77375b04cbcaee', rawBytes: 4_636_248, rawSha256: 'e2610211d3b9577d012638fe7e7e74ed7b4b708ce96b9e792e67c282a6492daa' },
        { path: 'translate/vocab-en-es-76b9ef220b22.spm.zst', bytes: 348_996, sha256: '76b9ef220b22cec379f097852ca6312cabf065d5ddfb05149d5af31aa050ec22', rawBytes: 816_054, rawSha256: '5ae254fa9b15aa182e70fd2a6186b1333c63a29a48043a9224c6aa4fcac058ad' },
      ],
      'en-nl': [
        { path: 'translate/model-en-nl-bccfa93a22ec.bin.zst', bytes: 22_991_428, sha256: 'bccfa93a22ec77e86dfa839dc49c1a11602b1918bb08dbdc8636b0fb8f5dcee1', rawBytes: 31_561_787, rawSha256: '7e8402da61972dc2fdcf7147c7f1e12f7916a6d9349514ee7a731288357575a9' },
        { path: 'translate/lex-en-nl-6ed3bcd2e369.bin.zst', bytes: 1_614_605, sha256: '6ed3bcd2e369a873452c0948597d5bc1c2e08878277635afab3385bb425798d2', rawBytes: 4_030_624, rawSha256: 'bb4922718f8ca6d746ad090c0a88110a664dc050ee3f311bce33698b4e1679e9' },
        { path: 'translate/vocab-en-nl-4e9d279e6813.spm.zst', bytes: 349_477, sha256: '4e9d279e681372a4dd9b81a737a5a06692d08ed1ecad3b58067e0576e838e5cc', rawBytes: 807_708, rawSha256: 'c09588ca5662b230ed65bd39a07f58d9f7dd21c3a19e4aeb1bff39bf3b297c56' },
      ],
      'nl-en': [
        { path: 'translate/model-nl-en-4337cb340c25.bin.zst', bytes: 22_001_741, sha256: '4337cb340c250f93360af3449e32cbfe059d9ba655ac1f2226d16180b93e8bac', rawBytes: 31_561_787, rawSha256: 'ff987741ff15a5d94fff16cbef28f2b0a85a6e9547d982fad60ac09d16d11270' },
        { path: 'translate/lex-nl-en-1d739818fbc6.bin.zst', bytes: 1_974_176, sha256: '1d739818fbc6bc2afeea12ecd382bfd22c5ec9847e26910080ef759ef5e047ce', rawBytes: 4_862_412, rawSha256: '811ac8f9dcbd12706e2d73a7057a7bbe6b9f0607d15170ffe9439977e8229b41' },
        { path: 'translate/vocab-en-nl-4e9d279e6813.spm.zst', bytes: 349_477, sha256: '4e9d279e681372a4dd9b81a737a5a06692d08ed1ecad3b58067e0576e838e5cc', rawBytes: 807_708, rawSha256: 'c09588ca5662b230ed65bd39a07f58d9f7dd21c3a19e4aeb1bff39bf3b297c56' },
      ],
      'en-pl': [
        { path: 'translate/model-en-pl-4c3e2a71b7f8.bin.zst', bytes: 21_869_196, sha256: '4c3e2a71b7f801eeb81394b3b4a66189b4ee850cf7202855157776c7fa55bf0b', rawBytes: 31_561_787, rawSha256: 'b0b59716bcc8f46b8dc6ab5c32a2732acaad42a5a6d9ae9b472526a1bb0d71d4' },
        { path: 'translate/lex-en-pl-9934637772a0.bin.zst', bytes: 1_379_394, sha256: '9934637772a0408e97b767b87580bd56678bbde6a1b9f73afd503aad174cba60', rawBytes: 3_540_052, rawSha256: 'd7d7b364673f633763c9f8f2e8ee9c7a184e92f4086e8b84abe870a2a8dbe5d5' },
        { path: 'translate/vocab-en-pl-7926a0be1849.spm.zst', bytes: 351_738, sha256: '7926a0be1849310fe58241d9b9539fe65f796dffcc7a8c52daa4a78234ebb2c0', rawBytes: 821_612, rawSha256: '2000f182efa8ce5f69bc3f9e574666b5bc2c0af684eedd32f69d15aa9021ea85' },
      ],
      'pl-en': [
        { path: 'translate/model-pl-en-bac2aaa11d0d.bin.zst', bytes: 21_997_629, sha256: 'bac2aaa11d0dd40aae999929702b3e97dd4c6e8780920a55edb58b40705593e5', rawBytes: 31_561_787, rawSha256: '06dbab3baa3bbceab746bc6a3bba807878f38536382c03acddf59d3edf3b5d94' },
        { path: 'translate/lex-pl-en-9ba237b16843.bin.zst', bytes: 1_809_189, sha256: '9ba237b1684337cd937e20205d2947fec2db65c08fa17b555e52236e87a41b09', rawBytes: 4_964_208, rawSha256: 'b295dfefa7022a62e105276e8c39fdfd67bffe588f4fd78583edd4e04ee0cb3b' },
        { path: 'translate/vocab-en-pl-7926a0be1849.spm.zst', bytes: 351_738, sha256: '7926a0be1849310fe58241d9b9539fe65f796dffcc7a8c52daa4a78234ebb2c0', rawBytes: 821_612, rawSha256: '2000f182efa8ce5f69bc3f9e574666b5bc2c0af684eedd32f69d15aa9021ea85' },
      ],
      'en-pt': [
        { path: 'translate/model-en-pt-b6ae4dfe27a5.bin.zst', bytes: 22_901_341, sha256: 'b6ae4dfe27a5fd5bfaaeb4d84c4297e69c83a329e7eb26ae6ceefafe5ab541c9', rawBytes: 31_561_787, rawSha256: '07892fd2544ee79dcb643615d8f2debb9793fae16842e87c328e27a3dd26a770' },
        { path: 'translate/lex-en-pt-c51d8fa1524a.bin.zst', bytes: 1_588_521, sha256: 'c51d8fa1524a4fd70ac32dc6ef8df2a7683ec8da1b7888ef0b82dc1fcbafd14b', rawBytes: 3_970_340, rawSha256: 'ccb4c31c9e1899d77a200e71a86958e6ef6c8649627d0bbf3f873b57d9f236bd' },
        { path: 'translate/vocab-en-pt-5b2ef32ade5c.spm.zst', bytes: 348_792, sha256: '5b2ef32ade5c06aa3503186dc8c73e0ff21374e097a071f04d73f8bb1ab0e052', rawBytes: 816_726, rawSha256: 'd9f46182823d5bbc84201252b2dfcac28f63e561f0ec827ed858f241864c9def' },
      ],
      'pt-en': [
        { path: 'translate/model-pt-en-f2543035eb4e.bin.zst', bytes: 22_030_075, sha256: 'f2543035eb4e0cf7814d373e7ae69a10d6b48bdcb47121b372ae7b796bbdf9e6', rawBytes: 31_561_787, rawSha256: '7b854f1ec5a485dd33efd7c1bc01dd7d5a57f566957c5e47722af333f0ce9157' },
        { path: 'translate/lex-pt-en-30d224e25a2e.bin.zst', bytes: 1_850_036, sha256: '30d224e25a2e1bdc3aa31af7398f4e317d96d71d463efe3284d4aef230f951c7', rawBytes: 4_634_492, rawSha256: '2685d8b6530be92a4db4cc61f15a097eb114552be15cb6c1699e9d2d99d24470' },
        { path: 'translate/vocab-en-pt-5b2ef32ade5c.spm.zst', bytes: 348_792, sha256: '5b2ef32ade5c06aa3503186dc8c73e0ff21374e097a071f04d73f8bb1ab0e052', rawBytes: 816_726, rawSha256: 'd9f46182823d5bbc84201252b2dfcac28f63e561f0ec827ed858f241864c9def' },
      ],
      'en-ja': [
        { path: 'translate/model-en-ja-f92259b99048.bin.zst', bytes: 32_431_590, sha256: 'f92259b9904812350b71f440c3328f3e2e856f31c1a3ab6002756380dd908e00', rawBytes: 43_849_787, rawSha256: '59ae659f9bb63e4f81f474fe3c03d3f4499434b5f9e779fab7c12a45f31fd562' },
        { path: 'translate/lex-en-ja-8954d5b63432.bin.zst', bytes: 1_751_977, sha256: '8954d5b63432366992b22ad2aaa11895e2643014835049fe677655540a705915', rawBytes: 4_128_360, rawSha256: 'edfb7eb47b98a2689b804ab3614c31b24f1257aa54b1154da3d85e1ae8152d9f' },
        { path: 'translate/srcvocab-en-ja-dd1e93d625d9.spm.zst', bytes: 345_747, sha256: 'dd1e93d625d9a8d8a42f75255343f302ea37527933eda1a490652b66a7408a64', rawBytes: 796_275, rawSha256: '970c98d174fc01e0339fbabbf45af36a4be3f26f819ec1a5ea1189f71e091889' },
        { path: 'translate/trgvocab-en-ja-5384abf34f0e.spm.zst', bytes: 361_180, sha256: '5384abf34f0e1298f795bd14909a577272059041e60f91a5eb10500e35d0ee98', rawBytes: 827_144, rawSha256: '3b3d9f8f3a034d98d0a476f1794fa79c01e4e98a967ceb6777a66ba2d03ec1e1' },
      ],
      'ja-en': [
        { path: 'translate/model-ja-en-dadb38563217.bin.zst', bytes: 31_973_916, sha256: 'dadb385632174c77ab57c130c9e3cab1cd1a6874fe85b799a8b0af439fe78c91', rawBytes: 43_977_787, rawSha256: '3a603e20bfe1be86071913f9e23ab5129075bc0a8490151020ac4821e4f17302' },
        { path: 'translate/lex-ja-en-571403c44adf.bin.zst', bytes: 3_359_102, sha256: '571403c44adfa4d545e9e4d537e0e7e56ab6bc3858669db7545c70b0bf39f31e', rawBytes: 9_348_172, rawSha256: '525f412f0d210536c2933c78ae395fa0bf2b5ee6cc5dda61ebc2e79410ebaee4' },
        { path: 'translate/vocab-ja-en-f41f32e36f87.spm.zst', bytes: 617_539, sha256: 'f41f32e36f879643a47fedbd0616fa12f416da62e23af8620ee4fc7705217acc', rawBytes: 1_443_222, rawSha256: '5cb217758bae05877bb3f0c2f612e4e7c1e4cb03c10db11f4a47098d7ae62919' },
      ],
      'en-ko': [
        { path: 'translate/model-en-ko-27a1ff5306d9.bin.zst', bytes: 33_362_245, sha256: '27a1ff5306d9325192e19bec69ad7ca870208937701602cdd259f49d53353fe6', rawBytes: 43_849_787, rawSha256: 'ffe5ef2ce3f2e944055e35310bab186f6a70d533a0ee4394adf716a0e383afbb' },
        { path: 'translate/lex-en-ko-d98258e56fd3.bin.zst', bytes: 2_451_078, sha256: 'd98258e56fd35c59555836286aeb4278df8275ee8b5eed314003d0895e93cc40', rawBytes: 6_449_612, rawSha256: '96efba97d4bb93ab362e5569bea0f115184d2f68d63b67305ee663c18e32fbeb' },
        { path: 'translate/srcvocab-en-ko-5d8d6196ece8.spm.zst', bytes: 345_003, sha256: '5d8d6196ece8c45747b78dfeea1364dc4097271ff04aea81364aa6133c080d50', rawBytes: 791_280, rawSha256: '8d4e3141868efd410eb86c2b60d41aa6bc6b46e4c4b2c0b85e3792493c69d802' },
        { path: 'translate/trgvocab-en-ko-0e9e37fe978a.spm.zst', bytes: 348_381, sha256: '0e9e37fe978a94ffa908180719517121d95b751012306976edf4e64f246ba78c', rawBytes: 815_353, rawSha256: '2ece21b28dd7022d36127d17423a74dabf544787dfc1cf614f7b565f93a4a1d3' },
      ],
      'ko-en': [
        { path: 'translate/model-ko-en-439031098a88.bin.zst', bytes: 31_458_175, sha256: '439031098a88a1975b0d3bfaccf99ea5a6c8448345a54e64ac9e1f032af07e7f', rawBytes: 43_977_787, rawSha256: '7cb30cbc0a86e242084756445268a2346136771c92b884d9b4ebb077f67d5507' },
        { path: 'translate/lex-ko-en-e09289af785e.bin.zst', bytes: 3_119_058, sha256: 'e09289af785ede03003a4ba0671095711211e203a0c10b966be0bb61d7c62010', rawBytes: 8_617_516, rawSha256: 'b26291f063ce216a74239275f0485534a38111203e59d42a2a56ba62d6eeb196' },
        { path: 'translate/vocab-ko-en-0ada2b1c9fde.spm.zst', bytes: 595_536, sha256: '0ada2b1c9fde85c727ee88d702d1444f9ae427fa85a5bc269035b936ba4a6673', rawBytes: 1_410_063, rawSha256: '1c72b740ab793cdc3a8f16913dd6b4e806c77421077dd2d85edeb7be38418598' },
      ],
      'en-zh-Hant': [
        { path: 'translate/model-en-zh-hant-8563ada56a7a.bin.zst', bytes: 32_758_465, sha256: '8563ada56a7a07323979057d9185e69eec530f70dbc06c1001089cb3f4c01c9f', rawBytes: 43_849_787, rawSha256: '559ab90d723a58c1f1e2ab7cc12137bc667af5ba3e325e3eb30b5cdc930db520' },
        { path: 'translate/lex-en-zh-hant-efbff0226db2.bin.zst', bytes: 1_726_096, sha256: 'efbff0226db207c2b698b711025e8a11c19ea66fc1cea816a6d182d2d3efff9d', rawBytes: 4_057_188, rawSha256: 'd891404d1436a7334df12539fe30a26f9e9f2b80bd42fdb8b5f8849e8a1e942b' },
        { path: 'translate/srcvocab-en-zh-hant-00736ec54a77.spm.zst', bytes: 346_110, sha256: '00736ec54a77532dd7c3f0c1473ed71503260465d67dc5c10d8096317ba932e4', rawBytes: 803_694, rawSha256: '2266df70492162a249ab1c0154f929bd6098b246544c666c1a0d5a24dde7d2ea' },
        { path: 'translate/trgvocab-en-zh-hant-41c1ce6c9e1f.spm.zst', bytes: 350_477, sha256: '41c1ce6c9e1fa4eb330dcef5abe718d2c32574d4c6a43dd37b2f22ad9907154b', rawBytes: 751_671, rawSha256: '22b91a4436d70b91ab8777c677252ab5fae2bc284d71f977df5206c110e3444c' },
      ],
      'zh-Hant-en': [
        { path: 'translate/model-zh-hant-en-5409128464ba.bin.zst', bytes: 33_343_885, sha256: '5409128464ba483dcc9b8a9994a232fbc3499be55c1bfc3dafc21e8219285a45', rawBytes: 43_849_787, rawSha256: '0aee91790894458f5d367551f6edcd4c9cb97852c34f221bcbf9f4701ebcf0cd' },
        { path: 'translate/lex-zh-hant-en-45332eaa996f.bin.zst', bytes: 2_360_209, sha256: '45332eaa996fe1b1c00c1a9fe084dfa513d84fc963c02fa84a0e9d247593685f', rawBytes: 6_385_944, rawSha256: 'aa7daf6cfc85c0cd2c10e2944d66f6da55497c9c6408789f3adfded4074c2fb1' },
        { path: 'translate/srcvocab-zh-hant-en-7f71a3343b2b.spm.zst', bytes: 354_022, sha256: '7f71a3343b2ba095545e64ad7799f5b1dae978ab5dbeea0702b6ec948654bde7', rawBytes: 769_669, rawSha256: '5cc6a76611dbf86219f109141533606b15ecb34eee83673bb86b2c16b14734db' },
        { path: 'translate/trgvocab-zh-hant-en-48763c078bb4.spm.zst', bytes: 347_743, sha256: '48763c078bb47d9be23559a1e50971545874382fc68a51faa7a39c2ff922768b', rawBytes: 812_572, rawSha256: '7bf002db37c10d3b114cc5588d7fdcb16c57d0fd1e2c34354c22cc9f0b6c3c29' },
      ],
      'en-ca': [
        { path: 'translate/model-en-ca-e226f70dc0f7.bin.zst', bytes: 22_714_103, sha256: 'e226f70dc0f72727d56107dc871ab0074f47eda1ba2c88fee013e60d2cf81f22', rawBytes: 31_561_787, rawSha256: '735881c99ff303e55eb2e92a3b86762523d5dd1a4797b2574b851062051426ee' },
        { path: 'translate/lex-en-ca-21af04d762eb.bin.zst', bytes: 1_538_773, sha256: '21af04d762eb5e1c0eef53953f95230974d068442178dbb4ca9eb8951f9e071e', rawBytes: 4_344_092, rawSha256: '8f2151a7fb75454f5167a8df8758ec02ab02c0302893851bad7caa6b729822fb' },
        { path: 'translate/vocab-en-ca-4d5e882e7278.spm.zst', bytes: 349_175, sha256: '4d5e882e7278133539e6b899e3c6a2d501ee09ac1af7f2c955e4855b74fb3132', rawBytes: 810_653, rawSha256: '64ebcb5f6cb5a954ced615e48a44a85e77a644e4910544014b299b8ee0fa1b1f' },
      ],
      'ca-en': [
        { path: 'translate/model-ca-en-c02a864c4cb7.bin.zst', bytes: 22_168_642, sha256: 'c02a864c4cb792b563a02067e6a2e6f220ac450ed3de60d849998df7007064e0', rawBytes: 31_561_787, rawSha256: 'b7f9c70823052f60c257eb1c4eff893abea3648aa9d1c23c8774e1e5ef061434' },
        { path: 'translate/lex-ca-en-470b9f9951a5.bin.zst', bytes: 1_667_664, sha256: '470b9f9951a51f1ab1e4267a9d41bcfc436ada9f10578a8a7a29f5f2bf84d10e', rawBytes: 4_359_552, rawSha256: '74880047539925630601d61aa6c29a0672046236ca6cf33eeaf6f6f6690e914e' },
        { path: 'translate/vocab-ca-en-e4b7830b44a4.spm.zst', bytes: 349_163, sha256: 'e4b7830b44a4188599d10a2726c309dc5ed4d5658e4fde5f672f47829bc64cba', rawBytes: 810_273, rawSha256: '6d22da90905873c2793d0805e34e5c27901b16e7e7a7a427696696f67dfe1f0e' },
      ],
      'en-cs': [
        { path: 'translate/model-en-cs-7a83ea3580b2.bin.zst', bytes: 22_714_358, sha256: '7a83ea3580b2d4f8fc490b38b74d7638e8eb488f2860f1ae66e0d5e7f75ba38d', rawBytes: 31_561_787, rawSha256: '1d7855f91c3e2b8ef79fbea62707d46ceb8a1ad01834ef6dd500f32a7006cc2c' },
        { path: 'translate/lex-en-cs-d08adc371880.bin.zst', bytes: 1_399_382, sha256: 'd08adc371880efb2685ba5f36d466027993b9788272ad8a37ccac63ee940ef54', rawBytes: 3_572_436, rawSha256: '699b9b59fe3acbcddf831380024b2e139f2cbe225dce96d59ade2b159318f58b' },
        { path: 'translate/vocab-en-cs-f9955569c41a.spm.zst', bytes: 350_374, sha256: 'f9955569c41ac41578c5f9923bb7d7dbe62ed343f6475cf31078608bd9f753d4', rawBytes: 815_154, rawSha256: 'ee4b8ce15c8e1237c5f7a2d04741341beb0a5d5c09820f7ec08f13ee2b212755' },
      ],
      'cs-en': [
        { path: 'translate/model-cs-en-68317506ddfb.bin.zst', bytes: 22_287_863, sha256: '68317506ddfb9c6b0ca38aaa47da82837a20764de83de54e9fe14f5a6c215f46', rawBytes: 31_561_787, rawSha256: 'c815273b31074492eaab0ccd78d33d7ac16f94088707ab2492abaedcb9ee0b75' },
        { path: 'translate/lex-cs-en-589ccd8040ee.bin.zst', bytes: 1_817_446, sha256: '589ccd8040ee6072e72d82f3ace02062491c26a61afd41ddd94089bc54fed3ce', rawBytes: 4_990_588, rawSha256: 'eba6bd9575251525f1941640ea0b6527a06e72a46421579eafea04d635ee20a8' },
        { path: 'translate/vocab-en-cs-f9955569c41a.spm.zst', bytes: 350_374, sha256: 'f9955569c41ac41578c5f9923bb7d7dbe62ed343f6475cf31078608bd9f753d4', rawBytes: 815_154, rawSha256: 'ee4b8ce15c8e1237c5f7a2d04741341beb0a5d5c09820f7ec08f13ee2b212755' },
      ],
      'en-sk': [
        { path: 'translate/model-en-sk-9765cf796937.bin.zst', bytes: 22_359_789, sha256: '9765cf79693796e6031f42892d50697898dd82044ff48f9a2319572597c3ffe9', rawBytes: 31_561_787, rawSha256: 'e33af359fd58c8958104b1b74b3ea302800ccba2f125c1629e09d7f9dd9a3804' },
        { path: 'translate/lex-en-sk-66dcee968a74.bin.zst', bytes: 1_247_884, sha256: '66dcee968a7466846e0e9924b9b9814e429ccd134177c4a4366055c4efd07c81', rawBytes: 3_356_348, rawSha256: 'f3d1aec4ee5246d6a6ee5dc7ed4c6b18f6071c7baca69bf1344aef675b95515d' },
        { path: 'translate/vocab-en-sk-49f63165c0c0.spm.zst', bytes: 341_557, sha256: '49f63165c0c04a461a83b148caa2364b47ca3aa513d1411be473b01b4d558319', rawBytes: 808_888, rawSha256: 'cfa6a9e601d74686b117f041eb1ad9de94c34219110b67367d570a9e27026a46' },
      ],
      'sk-en': [
        { path: 'translate/model-sk-en-3ff0a7572b1b.bin.zst', bytes: 12_641_384, sha256: '3ff0a7572b1b2c319b8de7825c263e502dbe9fadb44e5dc3d029774a1e20de72', rawBytes: 17_141_051, rawSha256: '1686f94838ace314719e945606a09a66dafd40847dd3fd352ad3f7a969aac62f' },
        { path: 'translate/lex-sk-en-235a55203e3a.bin.zst', bytes: 1_699_601, sha256: '235a55203e3a84e0f39a5b0e8606857f2944f8aff0ad20d41af46ce4b3b8e33b', rawBytes: 4_913_324, rawSha256: '18577a7ded6b9957c948f2a384683f7ce09def42336c8141eee7ba86b79e2c8e' },
        { path: 'translate/vocab-sk-en-73812cd813bd.spm.zst', bytes: 341_427, sha256: '73812cd813bd2e503a1cd5811c06e1f1f9284b873586ce2cf5ccc7f694340530', rawBytes: 808_082, rawSha256: '7d25655bd15f34d77db5d2cb96a51c7943c5528f37f83b677a09bb0ea4e4f59b' },
      ],
      'en-tr': [
        { path: 'translate/model-en-tr-c76db256457a.bin.zst', bytes: 13_065_518, sha256: 'c76db256457a62adfcc138e0e506901ad5e2c7000fd3c7e2cfa6a19f022eb1af', rawBytes: 17_141_051, rawSha256: 'ea3cd4ee09de190df265c78d84260e277a9a8a3ddff05eb55d72afe7fc0fdbf4' },
        { path: 'translate/lex-en-tr-788b3ef3a65f.bin.zst', bytes: 1_142_021, sha256: '788b3ef3a65fc604354942cccd9492ffb80472d0680bb9f2a47fd707a02e5801', rawBytes: 3_261_300, rawSha256: '3aba0be842bd4c192659c781e6fdce8eb9b2b1fff29a40d22f75da369d59f46f' },
        { path: 'translate/vocab-en-tr-263c27a85922.spm.zst', bytes: 335_980, sha256: '263c27a85922e52099a0c6e12ff3599d72ce870d2255b0af1a693a1213802497', rawBytes: 798_793, rawSha256: 'a220363d60391f7ce3df8ec9785424dbc00c24d5786d1a4308cf8ca3ed3385c2' },
      ],
      'tr-en': [
        { path: 'translate/model-tr-en-7797f95b4b44.bin.zst', bytes: 11_959_737, sha256: '7797f95b4b44a62de8ff4233530e7b752e62d90aa17622a63631e7e706891be1', rawBytes: 17_140_836, rawSha256: 'bd18594ac5a7f1d9997e7ea5bd80272082219cf8b1ce604766e4f207eb86abbf' },
        { path: 'translate/lex-tr-en-e86a893872b1.bin.zst', bytes: 1_817_316, sha256: 'e86a893872b19a02286b260b189c1c98c602b09eea2e05e8eb0af8d389bb7844', rawBytes: 4_662_492, rawSha256: 'd3374ab5267a73ee1aa1d926a298bd349426835f40856991ee959bc5cd4f9fce' },
        { path: 'translate/vocab-tr-en-e3b7133eb695.spm.zst', bytes: 349_554, sha256: 'e3b7133eb69572fc04634c0d0ec5926657fa5eb36d31d715781fe3413abed368', rawBytes: 811_353, rawSha256: 'ed328e589a3ccd70fd3ce7773fc3c01d8b7b18c687464cacf17fd40a8c0daadd' },
      ],
      'en-sv': [
        { path: 'translate/model-en-sv-423cd4672db9.bin.zst', bytes: 12_574_883, sha256: '423cd4672db902728c5c493db36397d1ae3d4a534998bc457ad31dcd63fe7e99', rawBytes: 17_141_051, rawSha256: '65ea0db8e658435846f297384face62dbf1804cfc92de8388b0e368e6ecc25a7' },
        { path: 'translate/lex-en-sv-afd09be8c4d3.bin.zst', bytes: 1_427_048, sha256: 'afd09be8c4d3ef162b45423f2608d23672a6bb55222b99f0f6ff14ec0ab37851', rawBytes: 3_948_180, rawSha256: '5761c39887a0e0cd3dd38d22cadc31cecd2a43b0514c4bba96b426736e7fd72d' },
        { path: 'translate/vocab-en-sv-bd66b6acac72.spm.zst', bytes: 337_453, sha256: 'bd66b6acac72ae771dd96445fc799f611880b1e695ea444da0535437710b8082', rawBytes: 793_868, rawSha256: 'ff7e366ff4228107e58d76ca348e7dea2eb325452363d68e0047e97fb483e40e' },
      ],
      'sv-en': [
        { path: 'translate/model-sv-en-729fe5d1804d.bin.zst', bytes: 12_667_710, sha256: '729fe5d1804d099655244ccb36c4c141f85ab5915bfc565f65ac9ba9cf577eb1', rawBytes: 17_141_051, rawSha256: '92d79e2725718b84aed486473bdfcbe6bba3e7094922d4bead8a121cfa346372' },
        { path: 'translate/lex-sv-en-1642fe7f66f4.bin.zst', bytes: 1_602_459, sha256: '1642fe7f66f47337ad7d9915022be622f761e73a1c4eadc55c1a2c8633ab99da', rawBytes: 4_645_680, rawSha256: '1c4640765e806d905cdc4f51158f6f869c78709b9e8a43070877965fa13c160e' },
        { path: 'translate/vocab-sv-en-1ba884da7973.spm.zst', bytes: 337_469, sha256: '1ba884da79738377c300bd84d7c7b06ce9c7ade7eb1447a4fb22f9e3b2fb8510', rawBytes: 793_049, rawSha256: '93427195fac4125722ed778707478ef78cb77b3fdf1ed5b93bee9fd36e30a8ec' },
      ],
      'en-ar': [
        { path: 'translate/model-en-ar-41dc919c1110.bin.zst', bytes: 22_272_394, sha256: '41dc919c1110508ad7f03ee53bbb28a54abd61d1b15bbc3fe51c5df5c9331016', rawBytes: 31_561_787, rawSha256: 'ae659d7045fc2e5d6ba50583586a5d94ee4358d92c019847e37b57a0e627faa8' },
        { path: 'translate/lex-en-ar-f5fe1d8d145e.bin.zst', bytes: 1_204_697, sha256: 'f5fe1d8d145e38b4c6fd9f7a35d0d5779388fa135743561e1d25e982d7191222', rawBytes: 3_139_692, rawSha256: '2b7194817c5dd9225ca90c0d908cc92e1d6d1f45625781a5feb037ac568d6a61' },
        { path: 'translate/vocab-en-ar-9f68a65a64d4.spm.zst', bytes: 351_089, sha256: '9f68a65a64d4c64ea41d94024160e1443ff51b6c7ba0a2f93e7702beaa0b1d25', rawBytes: 863_591, rawSha256: '8d93c54aa5e2044c416ec680b5ff9af0227bd698521666e8b1a1ea1b041fbae8' },
      ],
      'ar-en': [
        { path: 'translate/model-ar-en-beed6b0da737.bin.zst', bytes: 22_770_191, sha256: 'beed6b0da7378dfe256a9c0604a0d07dcb2b9ad4ce5295ac1ea6f1c5815eed65', rawBytes: 31_561_787, rawSha256: '7b7af0282dc5f4d8805b9a298c2fa828967e3f09ca10f1942ebeea0b2cfc12fa' },
        { path: 'translate/lex-ar-en-0dc3d51a8e41.bin.zst', bytes: 1_623_998, sha256: '0dc3d51a8e41da0ee6f53784e04b2cd044e20e15f15b09aa9c1d96047de803b4', rawBytes: 4_627_200, rawSha256: '4b45f14dbea40d368093a13563fc1ca48457ee70c1291c82b206f3baff210081' },
        { path: 'translate/vocab-ar-en-4e7256a9b84a.spm.zst', bytes: 349_058, sha256: '4e7256a9b84ae2773a5b32a234418d1c111a018b9e1bf2580ad83972d5166687', rawBytes: 860_035, rawSha256: '51b4ee3f828d10015464523d0b4f5a6c086b0b2a9bde716a581001cf6c260366' },
      ],
      'en-uk': [
        { path: 'translate/model-en-uk-ff694d02907b.bin.zst', bytes: 22_275_099, sha256: 'ff694d02907bdb7036b291d24e32600ee3c415aca70ffde5346bd6e130ba110b', rawBytes: 31_561_787, rawSha256: 'ed8bb4a811e1c45a259e91052080d25e5c8b4e2df0e59cb1521c04a57855ef97' },
        { path: 'translate/lex-en-uk-0996c9dab7ed.bin.zst', bytes: 1_140_141, sha256: '0996c9dab7edb0ea89acd854dcc5346647945a220436b454c5cd477068ae7048', rawBytes: 3_054_364, rawSha256: 'dbfd4f8dc95da9c575164f7fc95ef00a2fb5f7d9f51b656559f99eeebdb57c87' },
        { path: 'translate/vocab-en-uk-888881477ce9.spm.zst', bytes: 363_469, sha256: '888881477ce96954928a993c7df7d942a712b668a701dea01a0b5e76a46773f8', rawBytes: 922_077, rawSha256: '4dd6a91feff71e745395dcc0d52f885848ca0d843d5f70628ca51b3be1b70b45' },
      ],
      'uk-en': [
        { path: 'translate/model-uk-en-e396481ae9e0.bin.zst', bytes: 12_465_964, sha256: 'e396481ae9e04d359a46772ec222a164738dc2f5eac7cdb7df380940a2194df4', rawBytes: 17_141_051, rawSha256: '2e7b8bc9d2569d8b4ae244e964cdc343a0aa3735cc83ecb664be84a37cb45f48' },
        { path: 'translate/lex-uk-en-3e4c7f4c847a.bin.zst', bytes: 1_326_961, sha256: '3e4c7f4c847aba15f6bf190eea994a02faabef63ff5bc46a860045d6bfebaa30', rawBytes: 3_914_120, rawSha256: '32b5e0df493671a223cb5cb32430181cbb7fe6b5562c91dbc3d35410d37e5ff6' },
        { path: 'translate/vocab-uk-en-4e901bd72e6b.spm.zst', bytes: 344_405, sha256: '4e901bd72e6b8ea9cb4d772bf599bb961cbb950458bd8db915f9a367c58db85b', rawBytes: 886_410, rawSha256: '8b51480dfc4ca2d7a08d2bfdaa9e57353ca97e6cf3d5f9aba4c0179d3665bfc0' },
      ],
      'en-ru': [
        { path: 'translate/model-en-ru-a55b2af86653.bin.zst', bytes: 21_044_601, sha256: 'a55b2af86653d6e5f4501c674f3806535734f93540e83db19bffdafe456d0887', rawBytes: 31_561_787, rawSha256: '184cb5cda528eeefc0f75f5d0035d787b71d74af135e3c5608d01ae02ecfb920' },
        { path: 'translate/lex-en-ru-d7998ec23c85.bin.zst', bytes: 1_013_057, sha256: 'd7998ec23c850255c2436bab1a248944877f63bf1842e02f67e50807d172b1bf', rawBytes: 2_774_540, rawSha256: '4d91839726b960e70b6d05c53d0cffd16262832b1c0e1ea99d66f412dcc6a239' },
        { path: 'translate/vocab-en-ru-088a38d8b5fa.spm.zst', bytes: 345_737, sha256: '088a38d8b5faf6315b284e3088714f70a8c79438496b15826b6c62496503c447', rawBytes: 904_455, rawSha256: '56ee63e14e8cb926c394242adc3ed7cc602644c3d33058cff2ce2959d52a6258' },
      ],
      'ru-en': [
        { path: 'translate/model-ru-en-7ea801682242.bin.zst', bytes: 22_222_762, sha256: '7ea801682242498cb1ab3fcd7c17ed78d27849608cb9277781d27fe963b0c8bc', rawBytes: 31_561_787, rawSha256: 'aa0efa194b3dbd2da129ba0b8db8ef139126cb0914e57072f62061294746f1e2' },
        { path: 'translate/lex-ru-en-e22557093855.bin.zst', bytes: 1_553_356, sha256: 'e22557093855eb6e81170ffd91512fa49eac4bd17ffb1159eedc4339c6638aca', rawBytes: 4_397_908, rawSha256: 'c944e753f298bbdf6506388de7257fb48cbd12c83e2807e2c284fc323771895b' },
        { path: 'translate/vocab-ru-en-db7d5931908b.spm.zst', bytes: 366_313, sha256: 'db7d5931908ba7597ec12fcbab9109c5e254c582b1fe515e7d76ab2cd36388c6', rawBytes: 952_371, rawSha256: 'de8af5f87e231ee4016cec4bb482e6b584cb1ca34dcb624fc7b8398f25bb35df' },
      ],
      'en-th': [
        { path: 'translate/model-en-th-64245d72caec.bin.zst', bytes: 22_466_990, sha256: '64245d72caec9c3e05573ae7bf39f8eb1f07285214a4e6f88b27b78df05b7cb7', rawBytes: 31_561_787, rawSha256: '80e326097655fca75f841130da3338a849aa245374e1616448bcf37b9523a05a' },
        { path: 'translate/lex-en-th-6214e1e62f26.bin.zst', bytes: 1_202_033, sha256: '6214e1e62f26be63366c4f405cc9ca1c78f272e9005a5f8a650acb71ae16bf23', rawBytes: 3_016_612, rawSha256: '6961ce07f38e6c113a70855706aa7cad4cc828f986d1751c33f14699f885a2e8' },
        { path: 'translate/vocab-en-th-59a73a98188b.spm.zst', bytes: 372_200, sha256: '59a73a98188bbb03d8c9ab8bd02f72058c23d7671cc0c7980df79e4850718a53', rawBytes: 993_517, rawSha256: '5deff7093d558768f8c22406449202e27595f023cc383a2b66beed240ed46443' },
      ],
      'th-en': [
        { path: 'translate/model-th-en-27c4f9cc9d2a.bin.zst', bytes: 22_425_194, sha256: '27c4f9cc9d2ade0cfaaf3734c667342033a6687b7831051bd8eda48e3ba272c7', rawBytes: 31_561_787, rawSha256: 'f70a501324743668b031bee19cd001a66839e8e5dfc0b4a1c44d5ea99d4e8d66' },
        { path: 'translate/lex-th-en-5dd4e3082a66.bin.zst', bytes: 1_646_914, sha256: '5dd4e3082a661fe63f4f279f091be69a6ca21d5496849dbc9f270cab51dd14e4', rawBytes: 4_487_056, rawSha256: '3a7661a7f5c811c83f05f53008083b042fea0334fc6044ca1fda4982a8d48453' },
        { path: 'translate/vocab-th-en-d4ed7d2c170c.spm.zst', bytes: 372_594, sha256: 'd4ed7d2c170c75e9e08bc9e012b80d889018fb1d79f9945edb73907de58c5bc5', rawBytes: 995_429, rawSha256: 'b625d3dcdfa2b4bbec496c9a0a30d169c917464ac5ea75506c0699972fea95f0' },
      ],
      'en-af': [
        { path: 'translate/model-en-af-0945a2b6d54b.bin.zst', bytes: 23_216_574, sha256: '0945a2b6d54bf8652f08b8bac6cd01a7ecc7625b5711198e4b7367ab544d210e', rawBytes: 31_561_787, rawSha256: 'afc1dcb25774e61f513fe722e037744a18c23063ba799bb01f5cdec5cc79b502' },
        { path: 'translate/lex-en-af-28f1ed4022f0.bin.zst', bytes: 1_274_517, sha256: '28f1ed4022f0455c94841fd4c3012f5615f41abb6f1b64d144f4e7c09f5691cd', rawBytes: 3_193_340, rawSha256: '591e3465c6e5e8920e911cae36e1d92c61abe92b2d5ef9bf2f1d8b5825bba20f' },
        { path: 'translate/vocab-en-af-0ff7040c877e.spm.zst', bytes: 349_100, sha256: '0ff7040c877eaa7554f71443cf44d96ab59600cbe54214d567379e3b05ad7464', rawBytes: 809_195, rawSha256: '8d19c43df2142696227eb3462c6693bbc8c62cbd47b9a7372f86df2698864438' },
      ],
      'af-en': [
        { path: 'translate/model-af-en-9fcf5aab91e1.bin.zst', bytes: 23_075_105, sha256: '9fcf5aab91e10bfe5e92cc09d1721b7f80315c518452aac77e0a5bccdc7e69ae', rawBytes: 31_561_787, rawSha256: 'd43baa7ab565a6cdc2bc230a4ab6fcaf7b4a871e53e42cc7128e55871ef36086' },
        { path: 'translate/lex-af-en-192c205551bb.bin.zst', bytes: 1_611_752, sha256: '192c205551bb3a272f766a4de5d83fa240fcd6f2c7e50e79611c6ac3aa0e41c3', rawBytes: 4_082_680, rawSha256: 'c1df823cdd116180ecb8c22b3a76e8f6cb7d0eb9df55363fa2f826e5c194134e' },
        { path: 'translate/vocab-af-en-46910d6141d0.spm.zst', bytes: 348_790, sha256: '46910d6141d0e2cb4d9f40fbdf248d03d829fffbb076db84a30f29b9df9d6092', rawBytes: 809_319, rawSha256: 'b103314260d3979df36ad51a51095d81f5b306619a2543451617959822edacda' },
      ],
      'en-az': [
        { path: 'translate/model-en-az-1b9afa8d5626.bin.zst', bytes: 22_508_721, sha256: '1b9afa8d56267a864d07923117eda992b393c02e6ac5757ec936c87a74983f3b', rawBytes: 31_561_787, rawSha256: 'fcf1f5f36dd586db7078e938252f17ecb90ae6f2d1b28952fc3878738f81336a' },
        { path: 'translate/lex-en-az-e65500e0cd2b.bin.zst', bytes: 1_231_393, sha256: 'e65500e0cd2b921d90e30e14ad9b438db1f2899c04042c43f74c98677f0771a4', rawBytes: 3_166_552, rawSha256: '6b2f36c13a98c677af7a5f4e0087636fe2af44e004dd142add1ac2207cfa8ad1' },
        { path: 'translate/vocab-en-az-91e9c36e7a21.spm.zst', bytes: 356_843, sha256: '91e9c36e7a2179410aaac03b877cd0895888099979954f20cd749f3ef26f9a5f', rawBytes: 840_767, rawSha256: 'ebe0ebd2e652a03e2f23c2209b8c297930df2c5da9391c4afe7762ec04af899a' },
      ],
      'az-en': [
        { path: 'translate/model-az-en-6a05bff1756e.bin.zst', bytes: 22_591_895, sha256: '6a05bff1756ec62293abf382e0c3ed379208cd30c7f955dd7f62ec85016be040', rawBytes: 31_561_787, rawSha256: '21d16602a6b21738d2f750e918bc369b01d83e3d11d4ad1f9ce0a9c99599f50c' },
        { path: 'translate/lex-az-en-fad58bcdb71a.bin.zst', bytes: 1_617_609, sha256: 'fad58bcdb71a8383bcb4d110ec1f612c4b4315e5ad7850f7906762f8de1bc7ee', rawBytes: 4_820_648, rawSha256: 'd534a8a29537e2539cac09d23360f27291765a030d424e108b9b0cabaa593672' },
        { path: 'translate/vocab-az-en-dc3f8a572ae4.spm.zst', bytes: 355_866, sha256: 'dc3f8a572ae43906b0e33287a3f586913048d667caea4839ec5f6ba571e616f4', rawBytes: 835_773, rawSha256: '9ae0beed517ad39a95b4e1ae95be4ddfdeba8b004139886d40a3a50874e16aa6' },
      ],
      'en-be': [
        { path: 'translate/model-en-be-9dc139121253.bin.zst', bytes: 22_256_350, sha256: '9dc139121253c67bd356da909e57e08026a4dbbe6908e13eca80f2035666a687', rawBytes: 31_561_787, rawSha256: '88fb3a6e2cc4b936313596eef445a548e63e1ca3ef0dfa54b88229c3ce877116' },
        { path: 'translate/lex-en-be-2acfd556a204.bin.zst', bytes: 988_914, sha256: '2acfd556a20426eda64d01576cb35dc849dbb152dec2a2692fab288442a67a41', rawBytes: 2_623_776, rawSha256: '992bd4fe0c88dc5693515c5e872459c32bc43329db775d3d3349d480449354ec' },
        { path: 'translate/vocab-en-be-1d44a18697cc.spm.zst', bytes: 362_288, sha256: '1d44a18697cc8111aaebf63cee99c4299c2cc412b1463e1b8da293a121ea17df', rawBytes: 941_727, rawSha256: '19981e67e5359fef1cd6c08a868a42c17b010f1c62bfbf48037d7be55c0e2756' },
      ],
      'be-en': [
        { path: 'translate/model-be-en-107f7fc96d14.bin.zst', bytes: 22_040_236, sha256: '107f7fc96d14b9dbe1241a7b27d62e12fa83be9efcab4cc850b664bdb0fb02f5', rawBytes: 31_561_787, rawSha256: 'bd7148a6eef3df7d631f4ad1ebc01cd5770404a224c3c35eb54a901ac5340563' },
        { path: 'translate/lex-be-en-24d1c8813f77.bin.zst', bytes: 1_573_738, sha256: '24d1c8813f77d5c6ce23f81306e6b37f8a0b72e409d8cb73689fbd226edfcc19', rawBytes: 4_484_400, rawSha256: '2a18d88a7365ae7f6cd5786877f483ce17fb89e15c66d2bb0f38e55ff669393c' },
        { path: 'translate/vocab-be-en-eead6d918b39.spm.zst', bytes: 360_881, sha256: 'eead6d918b396f83db48ee14d90fae5fdaf09069f7d9271f98ca3328b2706d80', rawBytes: 937_488, rawSha256: '57157545394922bafc52ec143923d56b3fe59cb8101191bb2293e0d701aec731' },
      ],
      'en-bg': [
        { path: 'translate/model-en-bg-53612f6fccd4.bin.zst', bytes: 23_004_373, sha256: '53612f6fccd4be0c62a9a325a91094ac130301c976202425d8c8184967ebcb0a', rawBytes: 31_561_787, rawSha256: 'e2b30db98ac6706efc893067a74e51f36f015a8f820fe8a4f0f5052fa6a22f30' },
        { path: 'translate/lex-en-bg-e49b8c60c3f3.bin.zst', bytes: 1_150_376, sha256: 'e49b8c60c3f3ad94a76d97d94d46a7278cc27023e2299dba8d4826c2adda4748', rawBytes: 3_075_948, rawSha256: '93d4ca4412db269cc4164cbfa04c08edd0f65690c8264d6215a0522d4a13ec1a' },
        { path: 'translate/vocab-en-bg-9bb4902078de.spm.zst', bytes: 362_233, sha256: '9bb4902078de81ad820b8254950685f89be9d1510e6de90220bb994450742c6b', rawBytes: 922_482, rawSha256: '4bafad5fcc0e771ed82233d1e99d69dcb96487b430702f7e688615c8a61f3df4' },
      ],
      'bg-en': [
        { path: 'translate/model-bg-en-aab74c61e1f7.bin.zst', bytes: 21_619_339, sha256: 'aab74c61e1f7daa7520a9810e337749a51abb3a45512f7cd9263c0eec6a7f501', rawBytes: 31_561_787, rawSha256: '78f7e6e1435cc2d4a29cf597f493187fe29ddb9ce9d3766c287e2e6d37052d01' },
        { path: 'translate/lex-bg-en-ac39857f2d64.bin.zst', bytes: 1_612_063, sha256: 'ac39857f2d64c0b22058b9dddeb51a7d10f3bcda4dce25e29d35606239526a1f', rawBytes: 4_355_920, rawSha256: 'e661dfdd88aa9ff9606f237a60c910d97c2e710960199589579f628c5d8aa899' },
        { path: 'translate/vocab-en-bg-9bb4902078de.spm.zst', bytes: 362_233, sha256: '9bb4902078de81ad820b8254950685f89be9d1510e6de90220bb994450742c6b', rawBytes: 922_482, rawSha256: '4bafad5fcc0e771ed82233d1e99d69dcb96487b430702f7e688615c8a61f3df4' },
      ],
      'en-bn': [
        { path: 'translate/model-en-bn-ba19afbbfb38.bin.zst', bytes: 12_655_073, sha256: 'ba19afbbfb38a4c61e73cb0b8ab85de38addfba4d8f331a4ca916b2efb732206', rawBytes: 17_141_051, rawSha256: 'b63c8d5f8fdc1fcb8bbb2d20c751faab94af67ee1822427665119c93a11f6596' },
        { path: 'translate/lex-en-bn-b5f9c50602f3.bin.zst', bytes: 1_169_028, sha256: 'b5f9c50602f303ae4896c9aa5b02d0659fe919ba11ca987366f78fc62dcc6466', rawBytes: 3_207_488, rawSha256: '74ad4234a0a9cf57b21d99b34fefc14f7c731d7e76da7940eb0155c13a234b5e' },
        { path: 'translate/vocab-en-bn-a172f408877c.spm.zst', bytes: 363_901, sha256: 'a172f408877c11dfc19117d88e263ee4e556a7eb6a232128ae12b862ee004886', rawBytes: 981_226, rawSha256: '8895bebb290adc2a5ef46710d81be13d341883a8c6c233e0c060f968df0deef4' },
      ],
      'bn-en': [
        { path: 'translate/model-bn-en-1857c67d2afd.bin.zst', bytes: 12_434_508, sha256: '1857c67d2afd5f60afbab144dca9d6fd85eaed70e69f334c370438534db84b5c', rawBytes: 17_141_051, rawSha256: '14c1d9e92918e8d04cb0ed351ae386c3b5d5c62a6dc601d9515f4c7e6c2a3a56' },
        { path: 'translate/lex-bn-en-876da62d6650.bin.zst', bytes: 1_641_621, sha256: '876da62d66503fcffbe5ec88f7f94278b859acec40daa677d4a63ca4c8b87439', rawBytes: 4_793_596, rawSha256: 'aea901a6bd8722962551c0349b8570af684444028b62bbff465be9931e6e9800' },
        { path: 'translate/vocab-bn-en-89c47a8c9698.spm.zst', bytes: 363_959, sha256: '89c47a8c9698ab49e7fd0a2b2addc739ff2b59690b3a06cc8c0a300ba08ad6b9', rawBytes: 981_300, rawSha256: '8a6a4de992ccd47bae4227ec6420866374137d6cc88ed6e8b2f16b36322a9d37' },
      ],
      'en-bs': [
        { path: 'translate/model-en-bs-fc48b1b457f5.bin.zst', bytes: 22_411_967, sha256: 'fc48b1b457f54e14bb42f7e6b07be283d45f8b417cac1406212db017af275e85', rawBytes: 31_561_787, rawSha256: '27575113fffad6c45a0bad36bd1823c4f319ed30f65ec134815b67bdae0d9f8d' },
        { path: 'translate/lex-en-bs-50485d3dc180.bin.zst', bytes: 1_235_280, sha256: '50485d3dc180dc6b689e42683e79cd3dd6940c811eae371b6efc1124851e10e0', rawBytes: 3_214_628, rawSha256: '6847523f4d5df9425cda606e73f404c07e19452dac7659bdcc92743c46cba3c0' },
        { path: 'translate/vocab-en-bs-8398949edf4f.spm.zst', bytes: 351_120, sha256: '8398949edf4f1a337ff8b3de2ddce096a7164ec3c4c8ac0676c2df670fff508f', rawBytes: 823_444, rawSha256: 'dfed9c3e08e85a22feac7748a20fa981dca94f358115af2f45d704b9cc944cc8' },
      ],
      'bs-en': [
        { path: 'translate/model-bs-en-58463c12f2b9.bin.zst', bytes: 22_423_975, sha256: '58463c12f2b96b42d8415438c378780f83109f5ff66380db825737f6349e2bfb', rawBytes: 31_561_787, rawSha256: '744c61ec0b987c44717f192fcebda7c2a1ac34f5cbfb56672771d28ff79c82c7' },
        { path: 'translate/lex-bs-en-06a3d99378cc.bin.zst', bytes: 1_852_684, sha256: '06a3d99378cca3688149431ecc1371d927a201c28634db96161d626257220026', rawBytes: 5_155_408, rawSha256: 'dccff06320cb87aaa6f93c246038b453d0d0c6f47fa3acd1162f104ac6a2c43f' },
        { path: 'translate/vocab-bs-en-d1c9ba8eb54e.spm.zst', bytes: 347_424, sha256: 'd1c9ba8eb54eb2c3801f7afca08916c8e49f1f8bce765723032932dffba97935', rawBytes: 817_335, rawSha256: '320561e2cef014a6d626a64822add3a387c91f609f23ea3b7f421d194075c14c' },
      ],
      'en-da': [
        { path: 'translate/model-en-da-ac9419257992.bin.zst', bytes: 12_527_620, sha256: 'ac94192579925728aa5d07466d82687ec98c1a1830c23f504cdf8602b1bbc28d', rawBytes: 17_141_051, rawSha256: '0157ed1162dd5a7a0fc6a3cc86014ec21cb47a8febf77164df24d8921270bb29' },
        { path: 'translate/lex-en-da-281fc7a8ab66.bin.zst', bytes: 1_174_610, sha256: '281fc7a8ab661f6b072c272480197ecc12c17ef6154d3bc08fa981c7ba21177f', rawBytes: 3_864_788, rawSha256: 'd183786cae59a5df06d5b00c58e3ec2a5791d302240a65540fc6a1da2b66eada' },
        { path: 'translate/vocab-en-da-73acd70be9ea.spm.zst', bytes: 338_250, sha256: '73acd70be9ea03b68104b3fa79d5bdb5b99ea2f649e6966416dbc3553252e85d', rawBytes: 795_349, rawSha256: 'b06349522bf053e4a6f01efc4d1450e4fe35717a938a82831988c087229c9619' },
      ],
      'da-en': [
        { path: 'translate/model-da-en-27614baedc0a.bin.zst', bytes: 12_260_276, sha256: '27614baedc0ad5c58476b7c650fe9d5731a6dbb637e8579ee452a75d46208ef4', rawBytes: 17_141_051, rawSha256: '2c1ace24220c905404bbb1de14bfeda8a391ef8d6c56f3b193a9d3e340d99b12' },
        { path: 'translate/lex-da-en-717a476410a7.bin.zst', bytes: 1_608_890, sha256: '717a476410a74001ab7cc9b55c659ddf50dcdd5c12c1f8310e3be1bede80e2fb', rawBytes: 4_489_412, rawSha256: 'e5f50fba646e0d3cedf2957575aa84c3bdca6798ce32ccd63c956fc043d774a3' },
        { path: 'translate/vocab-da-en-592588858bb4.spm.zst', bytes: 338_888, sha256: '592588858bb4984163231f781f7952c1ad47e536800548e8e879cc0a534f3409', rawBytes: 796_018, rawSha256: 'b9392fcd9c53b802628d33a160f6eb52ca3d25a07ec9e015ab93b6bd5c7e8033' },
      ],
      'en-el': [
        { path: 'translate/model-en-el-dee8f401002b.bin.zst', bytes: 12_631_381, sha256: 'dee8f401002be92abb9948033a0dc07dbe1ed6ce854d9f0d9871cf3fcde533e7', rawBytes: 17_141_051, rawSha256: '724b358d399c6b23444de36d76e9e2630c7024c29d9e617323b820a11631535a' },
        { path: 'translate/lex-en-el-eee99925c6d6.bin.zst', bytes: 1_006_196, sha256: 'eee99925c6d67c17c8af08918984fefb998d2a925bd7d0868fc2646e55799ad7', rawBytes: 2_856_724, rawSha256: 'c2acd9241eb8a1e5b13a43efa5723628839d6e3b3dc7b93e2f20990a6ab81e24' },
        { path: 'translate/vocab-en-el-594e53fdcb58.spm.zst', bytes: 347_210, sha256: '594e53fdcb585fab1f03472180239da32a30b40c0783dc59ee1de84f3d02ab4e', rawBytes: 896_168, rawSha256: '0ffc5569d7f400f03539c5fc3e28ff35f1d0381eba0ec866c44aef0c26f3ce5e' },
      ],
      'el-en': [
        { path: 'translate/model-el-en-4681858a46f9.bin.zst', bytes: 12_486_138, sha256: '4681858a46f90c22fc02d89fc97c26a9301ac68f2ba21363c265fd0e846e9a4f', rawBytes: 17_141_051, rawSha256: '0a43c3716156061494d995d0c88113e789f8d919e0c88a15bc1ad360e0482a8c' },
        { path: 'translate/lex-el-en-82779368ff54.bin.zst', bytes: 1_361_262, sha256: '82779368ff54c53cdaee7fedd47f6afd28cfb156ae34bf413f53c1731c789b07', rawBytes: 4_295_860, rawSha256: '2c969b069b3d230feddd17db2d74eb658a9b33b960d2d40adbca5496c9784e85' },
        { path: 'translate/vocab-el-en-73d30af1a633.spm.zst', bytes: 347_452, sha256: '73d30af1a6337f143bb42bc524b0b7edab17fdfc5934854caf26e4a44179ac3b', rawBytes: 894_960, rawSha256: 'e1a1298cc2cf3968f3d7cc3b36bc463a4e1bf154272e8fb2f15142b54edc4349' },
      ],
      'en-et': [
        { path: 'translate/model-en-et-dfd5fe02fec1.bin.zst', bytes: 22_407_140, sha256: 'dfd5fe02fec145b2352056ce128eb4b1e515b2c8704e3130b4ca9280dec2c199', rawBytes: 31_561_787, rawSha256: '36bdc87f8d500861a5d286ebd3ea58df530da87e31b8a233f5e9c46c300c281d' },
        { path: 'translate/lex-en-et-5e5da5e1aaa4.bin.zst', bytes: 1_368_909, sha256: '5e5da5e1aaa48148a11df2155a67c5a1d49e673e47ff6ebd3d2dd554478cd137', rawBytes: 3_488_368, rawSha256: '259c60582f49449c226a6e5a369481c68322013f367e459e54c595686c05d4d8' },
        { path: 'translate/vocab-en-et-41ad1d1b1b37.spm.zst', bytes: 351_938, sha256: '41ad1d1b1b37a99d379251d3194a06a33bb5160761156275c849c05c3c32770b', rawBytes: 817_574, rawSha256: '89a3deea4ae7d674fb46a4dae39135dd4dfaac9786f2868d0b5bc5c0aca2ef83' },
      ],
      'et-en': [
        { path: 'translate/model-et-en-fff9da74420c.bin.zst', bytes: 22_209_211, sha256: 'fff9da74420cee845d6f163f9516244b768ee50d92e39378343b9fee85646b76', rawBytes: 31_561_787, rawSha256: 'df844b3a6df906b2e0682fb7765694f35b351854db00f964896d9c8c365fbff3' },
        { path: 'translate/lex-et-en-109854ff9fb1.bin.zst', bytes: 1_683_808, sha256: '109854ff9fb13acc068fbb5b0cadd9f11f2ebe092e3302a0dab80eacc28a9562', rawBytes: 4_625_968, rawSha256: 'ad9750f3b41cb5686e561608271a0dc935fc827bf43226e579a6f48a3f6b5f11' },
        { path: 'translate/vocab-en-et-41ad1d1b1b37.spm.zst', bytes: 351_938, sha256: '41ad1d1b1b37a99d379251d3194a06a33bb5160761156275c849c05c3c32770b', rawBytes: 817_574, rawSha256: '89a3deea4ae7d674fb46a4dae39135dd4dfaac9786f2868d0b5bc5c0aca2ef83' },
      ],
      'en-eu': [
        { path: 'translate/model-en-eu-6cf5cfc32e71.bin.zst', bytes: 22_597_194, sha256: '6cf5cfc32e712e5c3c01f502dc022b79f6e92105565c550b86d4c191a19d324a', rawBytes: 31_561_787, rawSha256: 'f28d03817b718806c9262e3d76960efb8cbd04d0721307c8e23edcae9364150a' },
        { path: 'translate/lex-en-eu-c3c40eaee20a.bin.zst', bytes: 1_222_367, sha256: 'c3c40eaee20adea72a84b0d091aabc245a40e90b7034f529fb7891ef3fd7b8fe', rawBytes: 3_149_580, rawSha256: 'a6a856a89acc6bbf970b6c5e51fe705bee6fe2b8007a3c31ae54ca2c6fd69aad' },
        { path: 'translate/vocab-en-eu-f516b6b08da3.spm.zst', bytes: 349_873, sha256: 'f516b6b08da38d3a493d3d3cf6d5881be5508536903ff0909f073898bdfeae6f', rawBytes: 820_820, rawSha256: 'd0cbd7a04e20c3a45bcf29260967db26a97c4787c03a9d867df0465bc104cec2' },
      ],
      'eu-en': [
        { path: 'translate/model-eu-en-a085223d2d99.bin.zst', bytes: 22_805_446, sha256: 'a085223d2d99b2162e5dc33ddbd25fc4b1db4a4ec7e35cb595faed1704a20e7c', rawBytes: 31_561_787, rawSha256: 'f0a31e26b381d6340b069da4d505e11d18ac91e42f0189d37ed5fe6aa3685ed4' },
        { path: 'translate/lex-eu-en-d016e1ec42a7.bin.zst', bytes: 1_374_364, sha256: 'd016e1ec42a7d025f082936c2b1e985d3ed1fe2622b638debcfba1b71bba3649', rawBytes: 3_738_856, rawSha256: '4be647536631440bdf68c59d3de5720d8e87a482e0493ff41767488b4df1731d' },
        { path: 'translate/vocab-eu-en-8689a86e4745.spm.zst', bytes: 351_849, sha256: '8689a86e4745c07299d1c7685a0f319a706782143406e6ae5950087318e6c70d', rawBytes: 826_064, rawSha256: '8f0cdff0c5bca8ed24d91c415f428d8b208f4991087723f38c1c28b59896de89' },
      ],
      'en-fa': [
        { path: 'translate/model-en-fa-aff2d085ca57.bin.zst', bytes: 12_958_002, sha256: 'aff2d085ca57d30c76b83ec3426fec2669a96b43189c9b7856616e3a4691adb0', rawBytes: 17_141_051, rawSha256: '456ad3952bcc59d208c76baba4dcef340ee4239416bd760d6fec27f9a16228f8' },
        { path: 'translate/lex-en-fa-ba2d2ed4a40f.bin.zst', bytes: 1_281_822, sha256: 'ba2d2ed4a40f2d9d41362326b5b105194acabee346e4e758adcd420130e580b5', rawBytes: 3_631_332, rawSha256: '8542e7fb2bfa3a11b89f8392b8adb0dbbf863cd34569488b7c4535a91c3ae6b4' },
        { path: 'translate/vocab-en-fa-fc10d2180a13.spm.zst', bytes: 351_852, sha256: 'fc10d2180a1308667f711ebc959c3fc37805d5a91c5f5e321fd24834e6cea6f3', rawBytes: 843_133, rawSha256: '6435d3d9d766159fe192ab90892540b438ad7adb7ab4ea4049f68d0b4cdea3bd' },
      ],
      'fa-en': [
        { path: 'translate/model-fa-en-1706534d8ffa.bin.zst', bytes: 12_962_638, sha256: '1706534d8ffa2c40b9c65180dd18a162ecccc0542afbc6aab64deff04210afff', rawBytes: 17_141_051, rawSha256: 'aa326306c177e11129de5bfeba518abc499c0b6005492766748a9c9ea6f4c712' },
        { path: 'translate/lex-fa-en-d166fc08650b.bin.zst', bytes: 1_427_008, sha256: 'd166fc08650b5f322bb6b8a742820525cd0d6ec7f9804395bfa81e99e8cac45d', rawBytes: 3_896_420, rawSha256: '4828cb060bd4375f8aabb85fed39c18aca52b738838394546f2ddbf707a6f28e' },
        { path: 'translate/vocab-fa-en-0f8abe5391e5.spm.zst', bytes: 351_802, sha256: '0f8abe5391e52a1a0ae1184bad81e450db32580087f2e0e0f6f770b50197f8af', rawBytes: 843_153, rawSha256: 'bf36943053883d6c0fc98c2985f676a0a37042e796bad0e3df0a813d9d5393f4' },
      ],
      'en-fi': [
        { path: 'translate/model-en-fi-8c772d71e6ac.bin.zst', bytes: 21_904_925, sha256: '8c772d71e6ac5eda7beaf484702a856c90bf826e5e20bfe3b447018d2173f5a4', rawBytes: 31_561_787, rawSha256: '88b0caa4cc6980d632801cb2b1950748f1dc43ad2ac83678917ad86c720b5cdd' },
        { path: 'translate/lex-en-fi-70b2a204c787.bin.zst', bytes: 1_374_448, sha256: '70b2a204c787ffa496e88458347cb3d2bb4438e12541a1cbf9fc78ef972a9077', rawBytes: 3_490_092, rawSha256: '26e95a87f87e4b0fa9a35524cf9fea691204504453877ba4ac81ccc66af1488c' },
        { path: 'translate/vocab-en-fi-18158b030337.spm.zst', bytes: 352_840, sha256: '18158b030337d5774e251174227999737fcafa5b277ed1b56bc35e2b2d984e3f', rawBytes: 818_770, rawSha256: '6a866911427f2916609ae89c7f2f04a78de3fdd8aa183039ecba986635d4f246' },
      ],
      'fi-en': [
        { path: 'translate/model-fi-en-2b80cd979770.bin.zst', bytes: 22_410_920, sha256: '2b80cd9797707ae096e7c167b827ed37b973aa41f1ac104351b5f4a2c454638d', rawBytes: 31_561_787, rawSha256: 'e3887341f18bcc7787d9b59eb1229b56eefce18d49b7ebf1e62c55d65a377321' },
        { path: 'translate/lex-fi-en-e942f0004bb2.bin.zst', bytes: 1_858_085, sha256: 'e942f0004bb2f4bc32a551097c6d26a3ce78fb5acaca76a899096dc47b5e4ad3', rawBytes: 5_195_132, rawSha256: '8bad431e07b062ba47f363b76e4656cc743fd608316d8a4830a4315e44ac9abb' },
        { path: 'translate/vocab-en-fi-18158b030337.spm.zst', bytes: 352_840, sha256: '18158b030337d5774e251174227999737fcafa5b277ed1b56bc35e2b2d984e3f', rawBytes: 818_770, rawSha256: '6a866911427f2916609ae89c7f2f04a78de3fdd8aa183039ecba986635d4f246' },
      ],
      'en-gl': [
        { path: 'translate/model-en-gl-0e9d52399e71.bin.zst', bytes: 23_052_514, sha256: '0e9d52399e71c7285e84df84b2380af48c31f012f2c6b9cdd79111e7d955f16d', rawBytes: 31_561_787, rawSha256: 'bec08e5408932c3813ccfb565ab7003d334dd6ca148c9d2bd074e17b8c0be1b1' },
        { path: 'translate/lex-en-gl-950466cbb844.bin.zst', bytes: 1_215_663, sha256: '950466cbb844744c37ef508ea0255cc76666ac0f1940c6b45a396e5fb59795bb', rawBytes: 3_007_680, rawSha256: '28621d3797a945ca0112c872640686586e77957b5421b0ef95886806b09d8874' },
        { path: 'translate/vocab-en-gl-741de7b1e854.spm.zst', bytes: 349_637, sha256: '741de7b1e854572e83b771cf9c7e1ae641ac8e7e1dc40e72d08c541b0b75c2ee', rawBytes: 827_026, rawSha256: 'da044600f961c4c977e747cc9fb8afd4c05829629033d344a575a93807ea1cba' },
      ],
      'gl-en': [
        { path: 'translate/model-gl-en-b3cbf45c539d.bin.zst', bytes: 22_568_466, sha256: 'b3cbf45c539d857bb220cd476ab4ba058e7574e531f15b9deb61180ea234152a', rawBytes: 31_561_787, rawSha256: '7e8ea0279166c72b0b430327533c643a88f26e80e4a9f9f294244a84213f3e6d' },
        { path: 'translate/lex-gl-en-d0dc57bbccf3.bin.zst', bytes: 1_640_275, sha256: 'd0dc57bbccf3115f608e6ce3bf25e19c9fd354ab54915fcfa28d15a1dcc03421', rawBytes: 4_367_596, rawSha256: 'fea6d0e1ea5d5e8e5f7207e4572867fb8f8d8b3f5f983a33067a06b218ab287f' },
        { path: 'translate/vocab-gl-en-74d37fdaae6a.spm.zst', bytes: 349_642, sha256: '74d37fdaae6a6ed2276db9079fb8c9e79f41624a81fbeae79d31db6495b49220', rawBytes: 827_023, rawSha256: '5157bf2e08eeac7b98703bf50a14653eab84607bb707a00db81585f61c814a6c' },
      ],
      'en-gu': [
        { path: 'translate/model-en-gu-2023687a904c.bin.zst', bytes: 12_444_018, sha256: '2023687a904cd4b891f26ea921c589de082968a5e9a7111b000fddde321433bd', rawBytes: 17_141_051, rawSha256: '0f2c8bc7f13ecb9b89459e8fd9af6d8736e0f6b1c8f8a80f747fcdc030d0a588' },
        { path: 'translate/lex-en-gu-d99a542abca3.bin.zst', bytes: 1_128_071, sha256: 'd99a542abca3bb78d7e6572f45aa881e6a7c0a0519b2f93a62da9fc40619a2ca', rawBytes: 3_179_500, rawSha256: '5699d5f0f6265766c57e8e860596091d16a7ea68e9e181a3310b8b52d79f8b5e' },
        { path: 'translate/vocab-en-gu-9d875622845b.spm.zst', bytes: 363_604, sha256: '9d875622845b625bfab45ef94b804fd8489f86dc7ee72e801607bf832cc7b5cd', rawBytes: 965_095, rawSha256: '74ce11b041bfc527eedded78594498419c781c81a3fcb3384a3485af70cc2325' },
      ],
      'gu-en': [
        { path: 'translate/model-gu-en-a0f2407adafd.bin.zst', bytes: 12_765_502, sha256: 'a0f2407adafd36067dfe046e3d4dc6ce487ce899e9c2afedecddd3a03683758a', rawBytes: 17_141_051, rawSha256: '7b16e4e64f2776c73d87db01922c091738566b6a6092a42488cbaee1385cb4ab' },
        { path: 'translate/lex-gu-en-de59be8f4b6d.bin.zst', bytes: 1_484_004, sha256: 'de59be8f4b6dddab064a6944bb75732ec9703edd2e6901432a67ce36788e65ea', rawBytes: 4_197_836, rawSha256: 'af01dbec5a1555ddad7c4b19878ecda00e6f9d179ca76a40ab2413de6b081cb0' },
        { path: 'translate/vocab-gu-en-cc3a608559fa.spm.zst', bytes: 363_740, sha256: 'cc3a608559facff08c704d0809782df7a6971b58f626c029ee5cb0c63eda3db2', rawBytes: 965_143, rawSha256: '6ad2aa442cc04398bd06b4f03a1027939bbfbaac5f87b3d21f667406f4f62704' },
      ],
      'en-he': [
        { path: 'translate/model-en-he-70496c922992.bin.zst', bytes: 12_858_768, sha256: '70496c922992741917ce4c72961e7466331eab6fe0826adb18d55f1a2e729636', rawBytes: 17_141_051, rawSha256: 'e37ac6e6f131704c85deb94a657aa20afbb44db2879f44aec9c33a34f4467587' },
        { path: 'translate/lex-en-he-fe93f068a50b.bin.zst', bytes: 1_150_241, sha256: 'fe93f068a50b8721a972e50e633a0c6017f8b25c961ec19b854a31498131c812', rawBytes: 3_066_048, rawSha256: '8795f4c5e19b4a196c9ed394c275a28a09e5ddbbf47ae16faa4446bf2b8bc7d9' },
        { path: 'translate/vocab-en-he-2cec83359118.spm.zst', bytes: 345_511, sha256: '2cec83359118511ac7c4f7aa071bc356feaecfa3f76d49bd3bf5263b08266b46', rawBytes: 845_017, rawSha256: '672b334afa84011200fdaee02c2fc7810910c35ae9ea7619be073c851703ce9e' },
      ],
      'he-en': [
        { path: 'translate/model-he-en-673f5c4954c4.bin.zst', bytes: 12_874_532, sha256: '673f5c4954c452775c90f087ffbbe603ffe1daca8b13009a64331b59bea7111e', rawBytes: 17_141_051, rawSha256: '7291cab3ec483b8cf524da96201fe947dca8c550132be21a06badeb946b5c079' },
        { path: 'translate/lex-he-en-4c598bb60f68.bin.zst', bytes: 1_611_935, sha256: '4c598bb60f68a22313c246b714e89c8ede5eb7789078f66b985fa38444588f57', rawBytes: 4_636_028, rawSha256: '427c88732cb93b28d2a947cace79f62aabceb7d6f4438516e85994b14a73b68e' },
        { path: 'translate/vocab-he-en-ac6008951d0a.spm.zst', bytes: 345_626, sha256: 'ac6008951d0a19504e3c2e7c13934d125879e855609d9cee0064bf36211de7eb', rawBytes: 845_177, rawSha256: '45f5d413b9208c5f24340ab0e20a63604a572784d289baa2d788deea946f79a2' },
      ],
      'en-hi': [
        { path: 'translate/model-en-hi-4d2cdcbd26a9.bin.zst', bytes: 12_548_777, sha256: '4d2cdcbd26a976bd9b1aa9173651544a075700d3f55e638fa88ae4d0f9d53b01', rawBytes: 17_141_051, rawSha256: '18682fa6aa1c1b2f78a6fcbcb354755094d623e65436ef7821720c5213e11a49' },
        { path: 'translate/lex-en-hi-b617f6ab1f16.bin.zst', bytes: 1_264_527, sha256: 'b617f6ab1f16cd730f413e0ceba4f67717db552e6b9d85b38fa132a9e6ed64d2', rawBytes: 3_504_820, rawSha256: 'b473f6fe41cdb7c1dbeeb714fc50314feab77b0af2b2da6f7830ee14492dd847' },
        { path: 'translate/vocab-en-hi-927b885d1e2f.spm.zst', bytes: 360_925, sha256: '927b885d1e2fc2cc1d5fee6cafd024511a04d5cb0b7da80e45989b5f17ded22e', rawBytes: 925_360, rawSha256: '8017cbf812bae400794c424699b89de90db06ac7a4ca67a420013a9f68b270c1' },
      ],
      'hi-en': [
        { path: 'translate/model-hi-en-7a5d9ba3fb72.bin.zst', bytes: 12_553_326, sha256: '7a5d9ba3fb726e7b06c091598b7862c7c961108fc17a340bd88b897c031351c3', rawBytes: 17_141_051, rawSha256: 'c82fd6ed3794b79fb9dde0718a22324502a408a9eca73497b5d0a4b8024ec6de' },
        { path: 'translate/lex-hi-en-631ad58faa96.bin.zst', bytes: 1_716_252, sha256: '631ad58faa9674014dc386afe60c4a9ab9cda9fc706f1a86d92bd31195898c12', rawBytes: 4_605_984, rawSha256: 'e789be33dfdb639e98f5cf9eb01aa945ec3c882f68f3c8860389cf846f0112d8' },
        { path: 'translate/vocab-hi-en-11197b63e706.spm.zst', bytes: 361_002, sha256: '11197b63e7063d17b01f2199c6c402a203b2a950551e72cde590774aa2f37dbf', rawBytes: 925_436, rawSha256: '9cbc02094ac2ebd75211b3bb6789a9d6fa112ce3c08e897f1645f18b21fbab00' },
      ],
      'en-hr': [
        { path: 'translate/model-en-hr-a596ac8dd542.bin.zst', bytes: 22_160_499, sha256: 'a596ac8dd542a955630acfe587dab5ab6b7520b19479cf58ba8fa5573b5c098b', rawBytes: 31_561_787, rawSha256: '2f34590dff70aec009d3c6e9bee7a4a18aa6a0a1978c7dc49c686eb454b77704' },
        { path: 'translate/lex-en-hr-93d00791cc01.bin.zst', bytes: 1_264_869, sha256: '93d00791cc010e0e060627d9a19506b9f642f4f1ebe5322706a0c94d5f8cf613', rawBytes: 3_232_644, rawSha256: '70cf1afc8aeb6d7ed7dc269ccdd4e40e2d139a2b1106313c94210d32b14bc845' },
        { path: 'translate/vocab-en-hr-a3c4cc9ca240.spm.zst', bytes: 349_542, sha256: 'a3c4cc9ca240bdc609af8479887775b2261ffb38e2975871e0f6565f0ad7908d', rawBytes: 820_766, rawSha256: '6b86a23aac0ba7aae69218826600afe1c70b3e5830814d9428f7248d23e016f8' },
      ],
      'hr-en': [
        { path: 'translate/model-hr-en-58463c12f2b9.bin.zst', bytes: 22_423_975, sha256: '58463c12f2b96b42d8415438c378780f83109f5ff66380db825737f6349e2bfb', rawBytes: 31_561_787, rawSha256: '744c61ec0b987c44717f192fcebda7c2a1ac34f5cbfb56672771d28ff79c82c7' },
        { path: 'translate/lex-hr-en-06a3d99378cc.bin.zst', bytes: 1_852_684, sha256: '06a3d99378cca3688149431ecc1371d927a201c28634db96161d626257220026', rawBytes: 5_155_408, rawSha256: 'dccff06320cb87aaa6f93c246038b453d0d0c6f47fa3acd1162f104ac6a2c43f' },
        { path: 'translate/vocab-hr-en-d1c9ba8eb54e.spm.zst', bytes: 347_424, sha256: 'd1c9ba8eb54eb2c3801f7afca08916c8e49f1f8bce765723032932dffba97935', rawBytes: 817_335, rawSha256: '320561e2cef014a6d626a64822add3a387c91f609f23ea3b7f421d194075c14c' },
      ],
      'en-hu': [
        { path: 'translate/model-en-hu-529ec6559d1f.bin.zst', bytes: 22_320_728, sha256: '529ec6559d1fa1785f6b1f183f4f74e46e825a014a62c622b33da9d1d62ccf96', rawBytes: 31_561_787, rawSha256: '0c42f56edca74b3f732a74c64553c47d0005b50cf095f43024601985fab5d461' },
        { path: 'translate/lex-en-hu-554f0ca65580.bin.zst', bytes: 1_333_194, sha256: '554f0ca655806d598e33e538babfb5f66a71b16eb03a12e6341e1d5e986deb0e', rawBytes: 3_419_024, rawSha256: 'b1c9763567bfa24082fee43a9c4cc05b8ceada949fa52f6686b11f70ce481238' },
        { path: 'translate/vocab-en-hu-e804ed8a9690.spm.zst', bytes: 356_604, sha256: 'e804ed8a9690a918fecb485329dc3ab2a10390c898c2139601668b461ee527fd', rawBytes: 832_855, rawSha256: '8c3038afc15c5a3f7bb3c6fc4c4962907632b6f6d0ce7444974504bef19ef57b' },
      ],
      'hu-en': [
        { path: 'translate/model-hu-en-9b6b7d5eeeee.bin.zst', bytes: 21_915_103, sha256: '9b6b7d5eeeee07c90894ff52d4d2b0fed8113770efead842145e67a697006a36', rawBytes: 31_561_787, rawSha256: '477d9ff69eaaf692e9c87b5bad681748f56da2f81b0dd393665c90f5d6f7d55e' },
        { path: 'translate/lex-hu-en-6178f498ed31.bin.zst', bytes: 1_784_387, sha256: '6178f498ed31b7f2924c23ab916a477dd4e351c9a8037399d8da0a4f4891f19e', rawBytes: 4_847_184, rawSha256: '9d701f7b9c7472ff0a02154983d67136ef50052b5955fbf32ced0eb8377d235c' },
        { path: 'translate/vocab-hu-en-d6700550fdce.spm.zst', bytes: 356_994, sha256: 'd6700550fdceab06afab2933057989014beada5b98db553d614299e41115a36d', rawBytes: 832_895, rawSha256: '77f61965a24b93eef9805d32049791b05fdc351ec4b3dfb938995f947390149c' },
      ],
      'en-id': [
        { path: 'translate/model-en-id-97e2b207f9df.bin.zst', bytes: 12_242_465, sha256: '97e2b207f9df9c52c20839acbe46b5506b4e7092653a608c0d0c20835efe2f9e', rawBytes: 17_141_051, rawSha256: 'f81f13eef703a4e0650ffc3138a0f4bab7b6c8bfd173ef1b7bda68d16b8bc7e8' },
        { path: 'translate/lex-en-id-85cef7215601.bin.zst', bytes: 1_308_163, sha256: '85cef72156015dd99347a415d393b1e7cc3d9914b2f71a888bc7f538fd987837', rawBytes: 3_515_428, rawSha256: 'd37f72bcab6e7bc52fd223350f95521b5810bb2486a97275f86077988fced3f4' },
        { path: 'translate/vocab-en-id-21b455ee1042.spm.zst', bytes: 320_862, sha256: '21b455ee1042533ad8fa9b48802102aff531fbd48d44652876311a0becd37eef', rawBytes: 773_211, rawSha256: '61bc7db24d3b6de638a02a280580a273fe0c942ecbe8a8204b2f81978211db22' },
      ],
      'id-en': [
        { path: 'translate/model-id-en-d194f9019a65.bin.zst', bytes: 12_864_875, sha256: 'd194f9019a65a121ff31d8ace97162a453afa646f233b54700564af9635edafc', rawBytes: 17_141_051, rawSha256: 'eeed3d8c2c78ec7011b31b2419e1d2dfdf2a7cc0ee0dbb1fcd164c934cb5d328' },
        { path: 'translate/lex-id-en-6df9cd1e2d57.bin.zst', bytes: 1_348_373, sha256: '6df9cd1e2d5708666002c6b310e853a769772741e516b2b47839ea0dced6ae03', rawBytes: 4_050_348, rawSha256: '7a543087d4e9c1fe2f6b6f735b5e31aeadab80235e734c0388278722042ee3a2' },
        { path: 'translate/vocab-id-en-2d4efe0a4791.spm.zst', bytes: 320_841, sha256: '2d4efe0a4791974e9377de5d63e9f5ac5f35c559cc8600481ec0dc9555b4cfd6', rawBytes: 772_941, rawSha256: 'a2dd1462abd17cccbbf3fefc562131f06b293f8ff6a5efad73ebb0176810d835' },
      ],
      'en-is': [
        { path: 'translate/model-en-is-8402e6c013b5.bin.zst', bytes: 21_926_606, sha256: '8402e6c013b5ecb857208e591ba74b0fc18d148045bd6fbcde5f6f40b4d4fc1f', rawBytes: 31_561_787, rawSha256: '459626236a49158aa555facd23e5f594e2f8416f4ebad32e0548af94c5b1ae0c' },
        { path: 'translate/lex-en-is-fd764cbcca28.bin.zst', bytes: 1_438_927, sha256: 'fd764cbcca28a4a46cd709d11966cc35a8f0f68c2c0043f57848295396b7c206', rawBytes: 3_837_564, rawSha256: '4927d2bed702141b4ddd8a5e7034b27fb17312fdb7e3cc5f455ccf2e2f6670e0' },
        { path: 'translate/vocab-en-is-1bc4b6654739.spm.zst', bytes: 351_867, sha256: '1bc4b6654739253e1957f9799879361cbabaa0984a38fdec6d48335eb5d581c0', rawBytes: 809_991, rawSha256: '61b2ea10edbe4cc61e36c833cacc2f55778ed9ca860cd382729060634d4b0adb' },
      ],
      'is-en': [
        { path: 'translate/model-is-en-3dd0dcdeb251.bin.zst', bytes: 22_784_368, sha256: '3dd0dcdeb25157ba631c43574b979877ff350b8a93296715be651eb6943e2b73', rawBytes: 31_561_787, rawSha256: 'd2c285755d37f710458f1a49db5391a123e4e41ca7bd9829dd87cc61e4907ee6' },
        { path: 'translate/lex-is-en-ab8ea8f40724.bin.zst', bytes: 1_520_156, sha256: 'ab8ea8f40724ff3d001da26f67dfe16c0ab7ac0f36ee1e2ebfe0def0035bfcf1', rawBytes: 3_951_884, rawSha256: '0655d05ccaf3cd2a01f910ef542455b7b14e66d96f6c95889079b9ca1ee168cf' },
        { path: 'translate/vocab-is-en-0fbe02de8682.spm.zst', bytes: 351_172, sha256: '0fbe02de86825fce8c0b38d3ce924e0e167a9baa63006c1cd9196abfa6d8103b', rawBytes: 808_315, rawSha256: '5c69f0c81f6198f5615ac5aad9d89eb81a46ae8ea396a9e8e274a76409d35e13' },
      ],
      'en-kn': [
        { path: 'translate/model-en-kn-8de6dd7464e2.bin.zst', bytes: 12_891_088, sha256: '8de6dd7464e2b309ce0a066aedfbfc112100f76287abb318c46666f568b9eea2', rawBytes: 17_141_051, rawSha256: '17a5ddc86e24f62c04aa15272930275812b5c1674bec50a877528680d5834d2d' },
        { path: 'translate/lex-en-kn-f8eb793b9a25.bin.zst', bytes: 1_043_956, sha256: 'f8eb793b9a2549a1e90db69f3e16958de61a3261903c1b4e0ff49bea0c568a09', rawBytes: 2_808_304, rawSha256: '94b660f37c9c29a904b48498a7202846faaeef16f30668f356336c29cefc0f63' },
        { path: 'translate/vocab-en-kn-001beeac3001.spm.zst', bytes: 372_208, sha256: '001beeac3001f64ee1c5b0e0bc49d6c4c001f62d0081f7bebc468745c11a43e4', rawBytes: 1_065_180, rawSha256: '1d41f1f6b67a8c29fa3aabbc7758b766bdd9acdbeec7d1277ab60c8e492c8b7a' },
      ],
      'kn-en': [
        { path: 'translate/model-kn-en-bc0e05f2022f.bin.zst', bytes: 12_964_143, sha256: 'bc0e05f2022fbc3d8bde97bc3e21eaa5d3bff0e3813b4249e34698d9707a2e00', rawBytes: 17_141_051, rawSha256: '49e8d3bd794b098047f7b177d9d0e6d3e49ac798c2b75bc132149cb46c5bfbfd' },
        { path: 'translate/lex-kn-en-0c09047e71d1.bin.zst', bytes: 1_525_360, sha256: '0c09047e71d1067fc1ae9f1466d8612837fd3d5a6c9413e3487b4be1a71e2cd6', rawBytes: 4_655_776, rawSha256: 'aa50a74f15e9ef8cf27a5b905c17037bd9d67883afde71b34c4138f9507fedfc' },
        { path: 'translate/vocab-kn-en-3de7f62da9cb.spm.zst', bytes: 372_652, sha256: '3de7f62da9cb9566a6a29082da8c06ad30d29c546f32d7247b69b7b2596a67e4', rawBytes: 1_065_636, rawSha256: 'd729397a42dba5801f330927a9956527161d6e0711b59fcea7cd2e862e6f36cc' },
      ],
      'en-lt': [
        { path: 'translate/model-en-lt-86aa3577cbcb.bin.zst', bytes: 22_311_787, sha256: '86aa3577cbcb5743900f01fd062e03c9480007d9e5824ae5a0741fc18389efb0', rawBytes: 31_561_787, rawSha256: 'd27c676d9d761c2abfffec83956e32b2923f3f745b56acdbd84c49d888cdc94e' },
        { path: 'translate/lex-en-lt-2c5c4bf64302.bin.zst', bytes: 1_293_319, sha256: '2c5c4bf6430208d41982f6af77b04652ffa9e66750d6068d55c22731b0f9f79f', rawBytes: 3_421_640, rawSha256: '5972c834218c7beea241dc8fe77c2e577a8d8b4eb3d3dc286d10ad890c64d374' },
        { path: 'translate/vocab-en-lt-77bd9e1fe272.spm.zst', bytes: 340_144, sha256: '77bd9e1fe272e80e18032d609b387b39e75cffea72a15d961dc006bd2310060e', rawBytes: 806_827, rawSha256: '5d38fe70ff4a50368af756b715b69519c9ee064c27cbceeabc90d4e1a10f25a8' },
      ],
      'lt-en': [
        { path: 'translate/model-lt-en-46b8bd76f10c.bin.zst', bytes: 12_344_957, sha256: '46b8bd76f10c46e1ffc4ec294a270b44899d49f111018a7110061de550026250', rawBytes: 17_141_051, rawSha256: '0aa4571ede6f68db2f14d2662875b4d2e6323aeccd75e3b4377ab9072a22db70' },
        { path: 'translate/lex-lt-en-8eb0012dfda9.bin.zst', bytes: 1_669_645, sha256: '8eb0012dfda9fc69170be85c3c5c99ffc742b1b4f39e2c05c693244d3f1adeb5', rawBytes: 4_724_124, rawSha256: 'f687821f4074063031b7857bd61232b4ef520f3cbac5a80d59993b27bf10a032' },
        { path: 'translate/vocab-lt-en-133507a5c1d3.spm.zst', bytes: 341_090, sha256: '133507a5c1d35a280580430598653a7901b62679230c176e29e968ea57640d3f', rawBytes: 807_623, rawSha256: 'df3c6b7e9aa74ab4cce9f4ec73a44aac80be05fcd41ae55198a92c07c5ee3109' },
      ],
      'en-lv': [
        { path: 'translate/model-en-lv-67bd9e660b50.bin.zst', bytes: 23_399_525, sha256: '67bd9e660b505c36245a6887fd63ceebdc56b1ef12d419616ff05909b85cb1a2', rawBytes: 31_561_787, rawSha256: '715f9f444dffa0b39e71955c28bffd30afa4cc8300a192ec8fabb766cc5ba11d' },
        { path: 'translate/lex-en-lv-fc8e637965da.bin.zst', bytes: 1_268_276, sha256: 'fc8e637965da42be3a606585df3cc56df35b7e27046d20a0ccf665bcd818841a', rawBytes: 3_359_096, rawSha256: 'd54b9bc278558444c5c25df5ae7339b73eee55cf79705f19fec672b6d55d959c' },
        { path: 'translate/vocab-en-lv-d6fd97c19cb9.spm.zst', bytes: 343_181, sha256: 'd6fd97c19cb9e8f6215445d53e5850cc1f626501278fd0a85e0d7b3885920e8c', rawBytes: 816_287, rawSha256: '63146b49ce46ba1283b6956e38efdd4899d1a409cad9d2b6a06cbd4e32ca0808' },
      ],
      'lv-en': [
        { path: 'translate/model-lv-en-0f22b0bdfde1.bin.zst', bytes: 12_482_619, sha256: '0f22b0bdfde1d48da68379ca5e949ff2808005e9e1be515bbfe84944c142ecd6', rawBytes: 17_141_051, rawSha256: '7a96dd363ae9b4485aa254ddbff042223a565a20bfe5ba0ba29b94d8ded0406a' },
        { path: 'translate/lex-lv-en-155a24e8ffb4.bin.zst', bytes: 1_569_767, sha256: '155a24e8ffb4b0bf17616bfc7f14f52e929d3141abe5c32f8779da5ae4b1ccd6', rawBytes: 4_214_476, rawSha256: 'dff852d317f80169899e2e1132277cf922fa7a117b060e09a14dd19c0e1a02b8' },
        { path: 'translate/vocab-lv-en-4adff5ab4f94.spm.zst', bytes: 343_290, sha256: '4adff5ab4f94a0425fad8dae73689cb077fcc6e21330034a1f6fbe7ab1abf235', rawBytes: 815_278, rawSha256: '585a265757c071f5694d1bb7e65b73f38b1d065a62cda61510fa6c54fb87d2c9' },
      ],
      'en-ml': [
        { path: 'translate/model-en-ml-6d6f0cd1f0b6.bin.zst', bytes: 12_313_061, sha256: '6d6f0cd1f0b6db78c2210f53e89611504beaabb32b4c3ddb92804ba81988618e', rawBytes: 17_141_051, rawSha256: 'c461749c8315f6417104cf4df32e5063e86cb101203f9629512294c1c8ab5337' },
        { path: 'translate/lex-en-ml-88f9a97bc34b.bin.zst', bytes: 920_892, sha256: '88f9a97bc34b974579f7c72d782ca27290df53c69965ffd4818b375fd0733c44', rawBytes: 2_532_960, rawSha256: '4a37286742244a130548b79823c9707bc0e56f373361e2cb56402f82e862c2b0' },
        { path: 'translate/vocab-en-ml-40129d4f0ef4.spm.zst', bytes: 373_531, sha256: '40129d4f0ef430b88c9ed9e5fed311279886bb419f40615620e72168e3468fab', rawBytes: 1_109_000, rawSha256: '8282614894087e4ffab325cbdb3aeeba35677f770ef8f253c189b392fe1f4d52' },
      ],
      'ml-en': [
        { path: 'translate/model-ml-en-b4fac0211c90.bin.zst', bytes: 12_614_713, sha256: 'b4fac0211c90c753adcad7ce63b6fe4fc009e8db12498c09d411b8d34b2345fa', rawBytes: 17_141_051, rawSha256: '5480719a5a8ac43acdf28db1c89a4d60837a475e1120ea0c4e021c4d5b7e6fd6' },
        { path: 'translate/lex-ml-en-11074a8d0643.bin.zst', bytes: 1_613_229, sha256: '11074a8d06430332055c022c4e2856b068df58c1884623ea6000a7b48ce0d836', rawBytes: 5_017_972, rawSha256: 'afb882ad10c9540c12fa105e1e5418a54ec8117f11c4f17d998adf1d445e308c' },
        { path: 'translate/vocab-ml-en-1477407d425d.spm.zst', bytes: 373_671, sha256: '1477407d425d51569541cc327e8b65075fa473e5812938ff2bc1ef972bf60421', rawBytes: 1_109_047, rawSha256: 'c6b2150c85a18cae437d4e7245ef29d4b3629b2c611fce812d115a59c3b80efe' },
      ],
      'en-mr': [
        { path: 'translate/model-en-mr-0c949d058ef6.bin.zst', bytes: 22_354_301, sha256: '0c949d058ef68cd0186c00bdaf8adbc85799e8905b31116b786920fb014e955a', rawBytes: 31_561_787, rawSha256: '1520f77c2f1c703b6148e4452b376ac28aec1e63c467eedec8a986864827ce8c' },
        { path: 'translate/lex-en-mr-c66f24533a2e.bin.zst', bytes: 1_045_865, sha256: 'c66f24533a2eb9bf9f317af12f4aace5448ce315e1cea376315fd24856e1f5dc', rawBytes: 2_731_352, rawSha256: '5f343589941c5445e9c27ee2d5329b6da65867590a4df79c09532aeef379bca9' },
        { path: 'translate/vocab-en-mr-0b9c7b675b6d.spm.zst', bytes: 365_715, sha256: '0b9c7b675b6dbb2e59aaa4a0ab0f5a71b6a1daaf62a19068bef56388baafeb19', rawBytes: 1_009_700, rawSha256: 'f71f279069e19a9a9317fd4fcbdffa6b2c621ee6fcaa369a92046fb7fb572735' },
      ],
      'mr-en': [
        { path: 'translate/model-mr-en-c181cfc4e25a.bin.zst', bytes: 21_419_446, sha256: 'c181cfc4e25a3b7d9095fdd1fecc684a0f2e2a3aeb8f0a70f355acaf830246f7', rawBytes: 31_561_787, rawSha256: '7e4ce4102d159b1d0154193859ee36e26232ad6b1bc656fd9de23ebf530d67b0' },
        { path: 'translate/lex-mr-en-47811853a789.bin.zst', bytes: 1_702_820, sha256: '47811853a78928858e97c38430c39ee417a1a12d7800fff11e39c5754ae7b3bd', rawBytes: 4_534_544, rawSha256: '27e8cb59d07bc1043a4b61ad7e15c2ce7b4c6aedc54cfe02514b4ad606f7c649' },
        { path: 'translate/vocab-mr-en-94e5d399e82b.spm.zst', bytes: 365_634, sha256: '94e5d399e82b728216d03818e31decd0571e93a8885eefcfd42cf34bd21cd0c8', rawBytes: 1_009_482, rawSha256: '1dbe32811a6f1324bfdd9a0e0fd919730044ee79b59f24b3f36f3e07c69a06ed' },
      ],
      'en-ms': [
        { path: 'translate/model-en-ms-00ff98a5146c.bin.zst', bytes: 12_929_281, sha256: '00ff98a5146cadcec474fcda5b8363e10d9b378c89e2fe3324767429b7791b61', rawBytes: 17_141_051, rawSha256: '3d6961462ffa711413d513624d7e6399b3560c2b0994daa73b0a45699e657af8' },
        { path: 'translate/lex-en-ms-5e5d8bbefc24.bin.zst', bytes: 1_529_099, sha256: '5e5d8bbefc24785eff0dfca450354eae2e5334e98a00e599a9b42014803fd799', rawBytes: 3_936_428, rawSha256: 'be8fec4866c9ed2cf669adaea2e259c4c22f34838032eb0ee117c10fcb968c4c' },
        { path: 'translate/vocab-en-ms-582af11b84ae.spm.zst', bytes: 345_201, sha256: '582af11b84aea26cc4690ff717a2822ad8aed790efaa13e4a1df9d96b4edd015', rawBytes: 802_440, rawSha256: 'c1f182330fb8c80778da36dd6e5bde59464db2390f623ea62817081cc759695a' },
      ],
      'ms-en': [
        { path: 'translate/model-ms-en-01b8ddcc883b.bin.zst', bytes: 12_280_411, sha256: '01b8ddcc883bbbc0b84a22fc12018c083b6b875346c22d0ae147f0ccda02707d', rawBytes: 17_141_051, rawSha256: 'db5c9415591f8a35c5c72046227b9c9398acade5df8afb5e6ac9f11f7d6650d5' },
        { path: 'translate/lex-ms-en-e83e700bc304.bin.zst', bytes: 1_584_758, sha256: 'e83e700bc30494790a785d7bde08e0476a03f0782c89c4f2325c9f756ccf53ef', rawBytes: 4_371_896, rawSha256: '1ef575be54a310eeace84c52e609f2a8c292f3c4b170376ee6ee3524c0c30316' },
        { path: 'translate/vocab-ms-en-69216b1db1fc.spm.zst', bytes: 344_899, sha256: '69216b1db1fce92ee6094fd852222d19e42e97d0b8402440eacfaa0de79a81c7', rawBytes: 802_191, rawSha256: '6db8c20803d5f9c9fff2b6c3950f5bda4a9fa14aaef1d92818f8a3d53fd850f9' },
      ],
      'en-nb': [
        { path: 'translate/model-en-nb-c633509c97e3.bin.zst', bytes: 12_516_084, sha256: 'c633509c97e3407a78c1ac3f678eb60cbb618a2360685080f346c1c87f23843b', rawBytes: 17_141_051, rawSha256: '78429eb7f544361061c9d9ec2f0872adf30b76e4c9ef3dbaab1210a0f2aa19b5' },
        { path: 'translate/lex-en-nb-54d37a85096d.bin.zst', bytes: 1_637_100, sha256: '54d37a85096d959aae21f3f570a9265ea7134762e19aa82481a248e70f9b5e72', rawBytes: 4_234_572, rawSha256: '0780a1659ef460864ba92da6d58ca6f9056fb8ec8be507c189aeb25ce23e429f' },
        { path: 'translate/vocab-en-nb-87d0d242105a.spm.zst', bytes: 349_272, sha256: '87d0d242105aae47d8321e91dd826cb72830eb1803bb8cee5d9bdcce83455f90', rawBytes: 802_190, rawSha256: 'cad75f2c3eccb9545b571ca32f235e6ffaae6d8a77bfa808cf8068948c421f10' },
      ],
      'nb-en': [
        { path: 'translate/model-nb-en-6734335d0611.bin.zst', bytes: 13_090_198, sha256: '6734335d0611856d5db5fd8bb9d08db3172474e50748c6a218b323c11460acd7', rawBytes: 17_141_051, rawSha256: '00ab7b969156f6c948be59dad4755e47a24eeb31aa39f02f1de7bce43081cc2a' },
        { path: 'translate/lex-nb-en-086620aa9803.bin.zst', bytes: 1_724_476, sha256: '086620aa9803fe4579e0ddfcb40e4ebf8c01c8ca95d66c1169bca81a6b1b6bb6', rawBytes: 4_517_876, rawSha256: 'cc07976874c905e859918be71d3fe993c9ec8696d986db2418bb1a16ff4ea500' },
        { path: 'translate/vocab-nb-en-a29cf0f36cb8.spm.zst', bytes: 349_287, sha256: 'a29cf0f36cb88319c081c4392e1079d2c240cc472499499428723ddc3c4a9262', rawBytes: 802_367, rawSha256: '23eb1743070efac5a447f4f72aafda69b1985af272cece85a2f0bb08e6fcdeef' },
      ],
      'en-ro': [
        { path: 'translate/model-en-ro-acacf72be3a0.bin.zst', bytes: 11_836_949, sha256: 'acacf72be3a0860c45ba8e37e36356aa264418f43fe08492cad4e34800da472e', rawBytes: 17_141_051, rawSha256: 'aa98c415e5beb1c5ee2f7d2508a3bbba949be223d7d9e5e1788ad0ae8598dda5' },
        { path: 'translate/lex-en-ro-83dd2508a9ef.bin.zst', bytes: 1_357_161, sha256: '83dd2508a9eff3ae0b401e08cb17073678c2ad1977b5d09e8efeab0ad7648a05', rawBytes: 3_739_880, rawSha256: '508bce64a8bc906a99043ad2f4855b4662e06f8827c1c6a75ab83181b4f17f81' },
        { path: 'translate/vocab-en-ro-05354daf8fb0.spm.zst', bytes: 336_827, sha256: '05354daf8fb0ba776492b531d4a10f616c27df9e6ba9d0d16d995fc477614458', rawBytes: 801_522, rawSha256: 'd89eedf6cbbcb30d7ed4b0b092189196ac2b010ec0c3ede33a6676b17ea1c95e' },
      ],
      'ro-en': [
        { path: 'translate/model-ro-en-65b9ab747153.bin.zst', bytes: 12_526_822, sha256: '65b9ab7471535d8a542e8bd059fa442caa3a2fba548026dd7bc06a989cb9b34a', rawBytes: 17_141_051, rawSha256: 'e7542557fc6dbafacddae7b48e67fcdb07bd67b3fb55a76139edf366eca5dbdb' },
        { path: 'translate/lex-ro-en-650cbc194a71.bin.zst', bytes: 1_559_590, sha256: '650cbc194a71ea4bc5e7f90980802d226cf17137f8aa6d22249221a4c29550f2', rawBytes: 4_691_708, rawSha256: 'd242745eadff6f345784fccf1d58046061501b28c8190ba5912a9da5f056cd2f' },
        { path: 'translate/vocab-ro-en-73c670866bbc.spm.zst', bytes: 336_276, sha256: '73c670866bbc24a46d1afe3f27514d4699e6714741659a642b22a498f0df1734', rawBytes: 800_832, rawSha256: '2a690fbcd1b79bc9b99c43d582252720e0900245c82ecc813c8eb05cf063fd0c' },
      ],
      'en-sl': [
        { path: 'translate/model-en-sl-c7aa9d806a9a.bin.zst', bytes: 22_036_195, sha256: 'c7aa9d806a9a6971ed00ba7565f88f9eea7f82a4afccb8eef9f5ad2d7e319718', rawBytes: 31_561_787, rawSha256: 'a34fc5cc2f52733f64e37f8512cf1ddc4723c08a7a1a59d01fc2b6e641fc2280' },
        { path: 'translate/lex-en-sl-78794bb2fbc2.bin.zst', bytes: 1_266_300, sha256: '78794bb2fbc2b11c656e03c21608d4b85c1a2a58a0981e17054b16d101aae350', rawBytes: 3_428_300, rawSha256: '2190798297bc12505f917189defcf451ab5bd2e815bc05df244dc291dc2ae63b' },
        { path: 'translate/vocab-en-sl-4fcec69e165d.spm.zst', bytes: 337_127, sha256: '4fcec69e165d39b061acdb861652e3601e26ea0bdff2bc8723555828496f395d', rawBytes: 803_212, rawSha256: '7cd295383c46824c05a05db76b543d3595f2516537dd22b77190a45c8919224d' },
      ],
      'sl-en': [
        { path: 'translate/model-sl-en-e6799be2554f.bin.zst', bytes: 23_428_321, sha256: 'e6799be2554f24b67c5fafce2ca105ee52dd76c1c83f75113f580d01c1b03378', rawBytes: 31_561_787, rawSha256: '9d15df58b60048366de4f7b6e727157ffdaea3a0fd1c1759ce232b057e2f991c' },
        { path: 'translate/lex-sl-en-73d8b5d54ca7.bin.zst', bytes: 1_545_228, sha256: '73d8b5d54ca7fca81bbe1624a1566e79b2b7a768788a7ec77c0cc17cedee77d7', rawBytes: 4_320_484, rawSha256: 'f456a49e437ccb4a547e4b51480e29c8b83f11e26a3713af35b078cd4dd255cc' },
        { path: 'translate/vocab-sl-en-2e265dd39128.spm.zst', bytes: 336_950, sha256: '2e265dd39128d39044459f2942067527f32d696c082e2e6d0ad4c9ccd64f911b', rawBytes: 803_078, rawSha256: '54ed331d3435e2bdc5b02462180197b77631f466fc0e61897b5469449857dd2b' },
      ],
      'en-sq': [
        { path: 'translate/model-en-sq-4f750f85eb9e.bin.zst', bytes: 13_294_033, sha256: '4f750f85eb9e2a71b45ebc55e21e370b7429a74de5c2f2a31fa3ef5fc5b527b4', rawBytes: 17_141_051, rawSha256: '8a90d17ab2798509e639e544caa1d577f7cf87c31b9ab7e53890c8d1d59b6eee' },
        { path: 'translate/lex-en-sq-8abc8a0a3e1a.bin.zst', bytes: 1_171_156, sha256: '8abc8a0a3e1a263a40e769a21f03cf80fb493c11bfee8b1f8079c3ad6ef395ca', rawBytes: 3_303_648, rawSha256: 'c901d1f5910315e0791720fa6f1275d79565e59d85013cf66b2f98cd9ba58ce1' },
        { path: 'translate/vocab-en-sq-985512cc791e.spm.zst', bytes: 350_067, sha256: '985512cc791e727163ea2f2cda5a7bd596064d4daaef706ee2c4a93b9841b5c2', rawBytes: 820_048, rawSha256: 'f27814dffca6102255ed7a338f2a83c16905a07e09444016187c768aaf9ac7b6' },
      ],
      'sq-en': [
        { path: 'translate/model-sq-en-c5f0bc8ccae9.bin.zst', bytes: 12_379_503, sha256: 'c5f0bc8ccae93f6b3123401af91f54fe59ea69d048eb05e02367afb2863acbb6', rawBytes: 17_141_051, rawSha256: '4b0ce319e7c8f7e1836ce18cb6522c83268e8cff54f2a7f5dcef270250a44475' },
        { path: 'translate/lex-sq-en-4e0044881aa5.bin.zst', bytes: 1_568_494, sha256: '4e0044881aa56676d77c78ecd7624501e55be17b46b3d83f631d644676cebdd8', rawBytes: 4_256_516, rawSha256: 'b2f51df0bc14b9f89a29d39652a80167ef413eb1579957ecea825cb0a7575c60' },
        { path: 'translate/vocab-sq-en-3c9879df2f15.spm.zst', bytes: 349_916, sha256: '3c9879df2f152e5be0156d5d3418f801ba3d3dc5da62eb03c4549f005384a870', rawBytes: 820_200, rawSha256: '6b7ce057b54ed983eb47087254ea8673e20a857739fc5b57874c80c3301bb91d' },
      ],
      'en-sr': [
        { path: 'translate/model-en-sr-34467c4c67b2.bin.zst', bytes: 22_502_199, sha256: '34467c4c67b210f798ca8b15e26a285d357585133d9f244c6b1eff9a221e74af', rawBytes: 31_561_787, rawSha256: 'd26e1c5a01f917c38ccda17d1bf116024ac4d988105e1bbf70bc5e8f9191c57a' },
        { path: 'translate/lex-en-sr-01c211de37ec.bin.zst', bytes: 956_170, sha256: '01c211de37ecf83bcff19da0949e9879e7c55c21936c3c12f5af3b5744ec9c0b', rawBytes: 2_542_096, rawSha256: 'b2ae22b4d7bc4295d25b8a55559ebbdbd8f728bc8de5c3d6f110bd44ce7d8962' },
        { path: 'translate/vocab-en-sr-a86654ebeb15.spm.zst', bytes: 360_481, sha256: 'a86654ebeb15e78ece526d24576907675239f477dba4ea70e914be6daa5c3197', rawBytes: 922_599, rawSha256: '7f54ba1554b7b1a89299a0ec5950535432f062b50a5f8c9bcd664a2444fa882a' },
      ],
      'sr-en': [
        { path: 'translate/model-sr-en-58463c12f2b9.bin.zst', bytes: 22_423_975, sha256: '58463c12f2b96b42d8415438c378780f83109f5ff66380db825737f6349e2bfb', rawBytes: 31_561_787, rawSha256: '744c61ec0b987c44717f192fcebda7c2a1ac34f5cbfb56672771d28ff79c82c7' },
        { path: 'translate/lex-sr-en-06a3d99378cc.bin.zst', bytes: 1_852_684, sha256: '06a3d99378cca3688149431ecc1371d927a201c28634db96161d626257220026', rawBytes: 5_155_408, rawSha256: 'dccff06320cb87aaa6f93c246038b453d0d0c6f47fa3acd1162f104ac6a2c43f' },
        { path: 'translate/vocab-sr-en-d1c9ba8eb54e.spm.zst', bytes: 347_424, sha256: 'd1c9ba8eb54eb2c3801f7afca08916c8e49f1f8bce765723032932dffba97935', rawBytes: 817_335, rawSha256: '320561e2cef014a6d626a64822add3a387c91f609f23ea3b7f421d194075c14c' },
      ],
      'en-ta': [
        { path: 'translate/model-en-ta-9b5b5caa2b82.bin.zst', bytes: 22_781_995, sha256: '9b5b5caa2b82365fceb64352d3c80f2fe3f891e537324267eb6b84823c406f83', rawBytes: 31_561_787, rawSha256: '83266ea604611756d1c3c358d7bed1fdf79a646c1f701b42c1db501c237c0f3b' },
        { path: 'translate/lex-en-ta-b898393600ec.bin.zst', bytes: 1_068_923, sha256: 'b898393600ec4acbc0017ee12887d08a13dd7bebe8cb2850021c906324989420', rawBytes: 2_746_824, rawSha256: '3a40b2175a114f3ca0ee5501c12e9636ef46f282304b041001f282baf4a5bc6f' },
        { path: 'translate/vocab-en-ta-dd8a074cc4a6.spm.zst', bytes: 372_451, sha256: 'dd8a074cc4a67b6a343f78658f1eb643e99e3ddd431ff7c50010bd4a64ca740d', rawBytes: 1_097_357, rawSha256: 'c4fd3cbcec4e7c8a80b7c0656092fb482b9f266b1e8c6cb171f81af394f0f899' },
      ],
      'ta-en': [
        { path: 'translate/model-ta-en-4cf6935d0e23.bin.zst', bytes: 23_151_000, sha256: '4cf6935d0e2389f620339832e19f52ee09d5c8abd00ec90f20b6228809b35aa1', rawBytes: 31_561_787, rawSha256: '5413fca6c35cd9c50157df1ebd425d6ca02713bfedc1ba7e5fb3050a437b13b6' },
        { path: 'translate/lex-ta-en-e6625b02a944.bin.zst', bytes: 1_725_316, sha256: 'e6625b02a9447a6edab565bb9905ac3fe844273fcd6dd9f51b54bfad2c33ad80', rawBytes: 4_940_884, rawSha256: '2eb77117d9997984fe700c386126865a6ca951fcfb78b3c29b2921a6a770d63a' },
        { path: 'translate/vocab-ta-en-f84c1b8e554c.spm.zst', bytes: 373_002, sha256: 'f84c1b8e554cb5f20f43d489a08f3e52ab127ea25f872603944d32d77941e4bc', rawBytes: 1_104_678, rawSha256: '5ce5f840335d9cbbbd76ef160ee2566ebe239d820d66a827996f40dd01467a92' },
      ],
      'en-te': [
        { path: 'translate/model-en-te-d0e60810d1c3.bin.zst', bytes: 12_340_904, sha256: 'd0e60810d1c3a94edc8ba65d85a2b6e228f5fc30efe07c1a05d7bc232f5c8cae', rawBytes: 17_141_051, rawSha256: 'a3fee2fcd39df975da28666c536adff60147dce59062fca6097bb42fb2a52500' },
        { path: 'translate/lex-en-te-aa3ecfebf2db.bin.zst', bytes: 1_046_424, sha256: 'aa3ecfebf2db7d0c1df550e181e6d428730021a43e0184d4d3474a9f62cf2a28', rawBytes: 2_832_156, rawSha256: 'ea44d146f6b4614586654d91d7b677ee617e2367be2eccd72e81aa0fa359b92c' },
        { path: 'translate/vocab-en-te-7b49c4c9c0fa.spm.zst', bytes: 370_401, sha256: '7b49c4c9c0fa165367ffaa472fb8cf5bf4e4fda2957e9cd6596f26a01cfe9337', rawBytes: 1_056_424, rawSha256: '41d0828d103a07e0608c604102ba4418fcb06e82b3742c1abc6d3ec343673e93' },
      ],
      'te-en': [
        { path: 'translate/model-te-en-87fa473b0097.bin.zst', bytes: 13_103_685, sha256: '87fa473b00978edcd2c55a1a88593897343d31073d68b7b98553bab68904ad9a', rawBytes: 17_141_051, rawSha256: 'e2ec7b13ba6148eba309244ee17dc935f1b71e95bbf57154216f6247877abb7e' },
        { path: 'translate/lex-te-en-1dfb9c2bbb45.bin.zst', bytes: 1_577_578, sha256: '1dfb9c2bbb45bc6847b1dadb639e586fcdfe8136f6ec3e7feefd6feafa24b6b2', rawBytes: 4_815_756, rawSha256: '5df84ca17e4cc76a73ef7d93f94f53a89f37a11a456f2b6373ff19c4ce4ef964' },
        { path: 'translate/vocab-te-en-50975a013fb1.spm.zst', bytes: 370_694, sha256: '50975a013fb16c2c9c027b18f894066da6a4a5df5d81b6ee78074d4b4b3fb004', rawBytes: 1_056_197, rawSha256: 'dd57e1d68316ae32f9ba3f77223f317ce39cd1ef72e69e6b06b7c1d1ba954052' },
      ],
      'en-tl': [
        { path: 'translate/model-en-tl-5766f025d7d7.bin.zst', bytes: 23_129_685, sha256: '5766f025d7d7240f054dd31e0f79af56104f78e8f692294ff40e1e0a3cedfdff', rawBytes: 31_561_787, rawSha256: '33b71965ab9c9c533c63444551c9483e811dd540e75e4cfe21d062a83a60b72f' },
        { path: 'translate/lex-en-tl-e002c774dad9.bin.zst', bytes: 1_066_146, sha256: 'e002c774dad901731babc5bee6788cd7562520a41e0f7bca09e2eaf2f916bc52', rawBytes: 2_782_328, rawSha256: '6e129305669e4b79ac6fed8f9f4bea3b7f1372440bc26670d94b40a4f3398164' },
        { path: 'translate/vocab-en-tl-b265e216424b.spm.zst', bytes: 346_548, sha256: 'b265e216424b3da205802e3257f7c2894dd29f19e2346d3641ae4310b41dad83', rawBytes: 812_108, rawSha256: 'bc9fe1743f2ef0b91c71506c47b0344ef9d3ce6047becfbced81c6c6dbb6109b' },
      ],
      'tl-en': [
        { path: 'translate/model-tl-en-ffabd0dd0761.bin.zst', bytes: 22_606_980, sha256: 'ffabd0dd0761f75e67cd20dbb43339d656ee35336bfb945594b122ab204369b2', rawBytes: 31_561_787, rawSha256: 'be2e4b60b2be35d8f32e3f68f0a3a567e6a4a27c521d5a9fd6017d1e47599e37' },
        { path: 'translate/lex-tl-en-9af820d35a96.bin.zst', bytes: 1_856_732, sha256: '9af820d35a96676487162fe7d6a364a85403e11b5e008f4dc0d066eddee23774', rawBytes: 4_952_652, rawSha256: '1b008e03e1de8894a33e534ac6fdf6222ec8fc8c13fb8b5c8485fdcb1a2e77ee' },
        { path: 'translate/vocab-tl-en-41810b4ccd33.spm.zst', bytes: 348_109, sha256: '41810b4ccd330eb78fbda64a694d5f483313b735e82212c3db43c8b57ff77949', rawBytes: 814_564, rawSha256: '87fc7d825b65eaf53d53efbd7f95125b8b4b92768b763a73ecf569ebfb789992' },
      ],
      'en-ug': [
        { path: 'translate/model-en-ug-d02305b6d06b.bin.zst', bytes: 23_912_148, sha256: 'd02305b6d06bf343fe6c3f8ce131293064f8ef809ac29e18f2583a37c659beb6', rawBytes: 31_561_635, rawSha256: '0fe41f8efab57c8f763d82af523f0219f5e4b90d559abccb4bf0c51d6af16660' },
        { path: 'translate/lex-en-ug-f5b58b440499.bin.zst', bytes: 774_862, sha256: 'f5b58b440499b3acb2bd71416ac48285e45cedca9ec5d777c9d30d7a24c07449', rawBytes: 2_044_456, rawSha256: 'adae8854b9d17cb4c2b72ec8a6a67e44a3d800497b5bb360376d07c74f88688f' },
        { path: 'translate/vocab-en-ug-2b5899576473.spm.zst', bytes: 339_658, sha256: '2b58995764735f9da257d5343af072904deaaa6a32dcce453af63820ce48aa1f', rawBytes: 869_060, rawSha256: '730c6534e78e36115aae8df060359b9c85db5c7c6c43279f3eb76c3fbdd7f80c' },
      ],
      'ug-en': [
        { path: 'translate/model-ug-en-f7758792e4f5.bin.zst', bytes: 23_150_967, sha256: 'f7758792e4f5fcf53a772ba564e03669df4131d326c3958aaabf555d03b3f6bb', rawBytes: 31_561_635, rawSha256: 'ffc0db5c5de708fb4dd6440b1d6b1e4645ad48a8963d98d9240aec8bb044d0f9' },
        { path: 'translate/lex-ug-en-8c7b9bb8c3c0.bin.zst', bytes: 1_273_514, sha256: '8c7b9bb8c3c0f614c51ddf05f015dd7065e70cd5e989b6d049396753f7924592', rawBytes: 3_452_416, rawSha256: '19e5bfef380a0fd796c335f69776c6d86eba28aed13d5ca8ff5fee2b78e32d2d' },
        { path: 'translate/vocab-en-ug-2b5899576473.spm.zst', bytes: 339_658, sha256: '2b58995764735f9da257d5343af072904deaaa6a32dcce453af63820ce48aa1f', rawBytes: 869_060, rawSha256: '730c6534e78e36115aae8df060359b9c85db5c7c6c43279f3eb76c3fbdd7f80c' },
      ],
      'en-ur': [
        { path: 'translate/model-en-ur-fe094099d85e.bin.zst', bytes: 22_014_691, sha256: 'fe094099d85e18794c75ee9573587c3f067c181bf4f786bf9755b63c59ce747e', rawBytes: 31_561_787, rawSha256: '0c29a5776a42ccb68f7969f41e64c0cd7a16ff00a5bfed0ed2809039febc202e' },
        { path: 'translate/lex-en-ur-66fbfabe2fb3.bin.zst', bytes: 1_141_449, sha256: '66fbfabe2fb3abf468bd70cd8223783c64e712664b8dd52e7c0bec3c442075cf', rawBytes: 3_067_772, rawSha256: '64fb95c1f2c782cc76227b5d3a09e08cb30fea7b14a27aad69b929ad25f24401' },
        { path: 'translate/vocab-en-ur-05d4fd47b2d1.spm.zst', bytes: 353_598, sha256: '05d4fd47b2d1d17f44184651549906661a1f5c293fdd85f5e0f300aeae6de94e', rawBytes: 842_549, rawSha256: '24be4dacbcb080e4dba5cd025fbb90113de346dcb49930520f49fed484ac2d1f' },
      ],
      'ur-en': [
        { path: 'translate/model-ur-en-13bc7d0fcb6b.bin.zst', bytes: 22_297_469, sha256: '13bc7d0fcb6b46984fb0351d77a7d45ca26ce742963fb92b95ec86ea7cb52d91', rawBytes: 31_561_787, rawSha256: '4915518d1699fb72c390603605d3ead9fb87a8c2f70092089a27df22a7c540d0' },
        { path: 'translate/lex-ur-en-8a67ab5d903a.bin.zst', bytes: 1_391_007, sha256: '8a67ab5d903a3d9f50b2aa0f6ac3d40ee43f1b2f31fcc2e2def2d1ab322edf35', rawBytes: 3_518_528, rawSha256: 'afe891a57dc54974e322fc30feda41f32b5d7d2697a03bfc649dac5e079ae81e' },
        { path: 'translate/vocab-ur-en-2703e79397e2.spm.zst', bytes: 353_623, sha256: '2703e79397e2fad4ee1d0f6bb0c61581d9484a2d898a4bcd8c90b476891eb2bb', rawBytes: 843_115, rawSha256: '48304e0f0e30cd69a0d50f0fc61ba6ac2d75f86bab70d7ee59f7af14099e2e28' },
      ],
      'en-vi': [
        { path: 'translate/model-en-vi-4a48edf88d1c.bin.zst', bytes: 24_034_236, sha256: '4a48edf88d1c31af324f610c5d58540e231c6eb724ba77be77b9772d8dd969cc', rawBytes: 31_561_787, rawSha256: '04fa6044593a404c2aa02b3096f203880852df6f8f41e5eb966ed9f2b4366737' },
        { path: 'translate/lex-en-vi-bbd8db580c38.bin.zst', bytes: 1_708_810, sha256: 'bbd8db580c380045eec351fd6a20ad0205853418fff56dbd2cc45c4c70bf4b95', rawBytes: 4_597_684, rawSha256: '18116817fcd3d24dcdfd97cb57e9e60472800dae3b8a007f6f36d61d645f699c' },
        { path: 'translate/vocab-en-vi-f92b1bc63a78.spm.zst', bytes: 342_504, sha256: 'f92b1bc63a78b5d6df7393bcd82116300adfc281f6dfc2b404f60f343828300f', rawBytes: 785_200, rawSha256: '76daa9a49e393e50c865c889290e4dc36e9453e5e1ec9df7b9f3bc39ea782537' },
      ],
      'vi-en': [
        { path: 'translate/model-vi-en-eb86a2f72274.bin.zst', bytes: 12_760_071, sha256: 'eb86a2f722748313dc709baf74f8fdbcf75c1cd772d2d463d0f63d370addd495', rawBytes: 17_141_051, rawSha256: 'de4bf2b9ffb4d910e32720ec3a43655fb6f4062ce5219332f824fc1bdca7a5f4' },
        { path: 'translate/lex-vi-en-58e1e76d4c74.bin.zst', bytes: 1_420_635, sha256: '58e1e76d4c74e19ada9e24a571104090b09df3cc785cfabbbb20f878bfe4bd56', rawBytes: 3_910_184, rawSha256: '3a071ed3d982f6eb6ee116b84067bf70041e4229e43ea65ecb6d7c2796e8851b' },
        { path: 'translate/vocab-vi-en-5d23256e5834.spm.zst', bytes: 318_635, sha256: '5d23256e5834fa7dbab6ad4c6a33f7482a4c3431b08e4ba10c3d9b79368cd9cb', rawBytes: 757_250, rawSha256: 'cb152765d1e71ea3cf96fdb339c764b7201be7b9ab32e20cfebcf16a20fc0939' },
      ],
      'en-zh-Hans': [
        { path: 'translate/model-en-zh-hans-f0c96e546b0a.bin.zst', bytes: 32_923_790, sha256: 'f0c96e546b0af7c1fe84647d450b1eba0b0591c167e1ead135b334e4b54f6e08', rawBytes: 43_849_787, rawSha256: '4e5accc141373565ddc8fa1565bceaa8d0c3482a82cab8131c719ebcc6c2157c' },
        { path: 'translate/lex-en-zh-hans-c7e4b2ee202e.bin.zst', bytes: 2_499_275, sha256: 'c7e4b2ee202e6cf526d07f9c5a47b759ba32b0b42a5353d3db4ee1ff3bfb5217', rawBytes: 6_506_248, rawSha256: '4a5e5827788060f1d718a8132b69440929387514a045796e9b77f935db68c055' },
        { path: 'translate/srcvocab-en-zh-hans-ec495ad8f0c8.spm.zst', bytes: 348_078, sha256: 'ec495ad8f0c80ba4eae5ac3b9a8e2ccb4a3a7becb1992efcfea5f4653ffdece1', rawBytes: 806_952, rawSha256: 'bd9b65504acc6d9726dd281f7defc2adb7c2c22d0688fe2f84697de25197c8c5' },
        { path: 'translate/trgvocab-en-zh-hans-25c6c984a755.spm.zst', bytes: 354_994, sha256: '25c6c984a7556cb6478b9f1748ff68d8fd433c0e7d472bfdbd4d64a2dffa21f1', rawBytes: 772_004, rawSha256: 'aded6993c36e440284d11cec3f6b8aef9c0e43188a772d80be342a713adf223d' },
      ],
      'zh-Hans-en': [
        { path: 'translate/model-zh-hans-en-37af47d465cd.bin.zst', bytes: 32_186_434, sha256: '37af47d465cd0bfdf5cf3c6452e860c6682519a7109f86c33cf5f332a3f4cfa4', rawBytes: 43_977_787, rawSha256: '5cd149601802fc8a18124a1c1306144dbbedc058630c4ddb2d53aa76fa9c7c06' },
        { path: 'translate/lex-zh-hans-en-59d9e4341d8c.bin.zst', bytes: 3_427_789, sha256: '59d9e4341d8cd4403ea1d12fc54c6100c4f25a7529df1f21f3d35952808e7d45', rawBytes: 9_219_192, rawSha256: '8524dd4c93ffd7f0ae7be32f77a7c14fea7cdbbebe34ea6ad0ec368d5ddd8b13' },
        { path: 'translate/vocab-zh-hans-en-4f9c18c3665d.spm.zst', bytes: 611_595, sha256: '4f9c18c3665d995845a4e3ff71476a881a2c4257a5caf88a042237f4d1f14e58', rawBytes: 1_359_697, rawSha256: 'dff594318ab7d8b7b60b844ab98ebe6b932ae8045fab15235404c787715965b3' },
      ],
    },
  },
  voice: [
    { path: 'voice/whisper-small-encoder-q8-969f5ac12974.onnx', bytes: 92_324_809, sha256: '969f5ac12974340386bf7a02ea6626003e5e2dee396ffc6ab0eec282bf55ba06' },
    { path: 'voice/whisper-small-decoder-q8-fcfc6100dc73.onnx', bytes: 156_780_950, sha256: 'fcfc6100dc7339e7507e10f8b274350be7c4f8d8b575f0293f94cc0e156d6d24' },
    { path: 'voice/whisper-small-vocab-50d6a919f0a0.json', bytes: 1_036_584, sha256: '50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a' },
    { path: 'voice/whisper-small-generation-config-0b7407a4e53a.json', bytes: 3_837, sha256: '0b7407a4e53a677f826e03c75d409e6f830663932bf43dda3b08c5efa2223279' },
  ],
  // Spec: docs/internal/specs/plugins-speech-enhancement.md (section 10, step 12)
  cleanup: [
    { path: 'cleanup/dpdfnet2-48khz-hr-0b399f8a58dc.onnx', bytes: 10_596_848, sha256: '0b399f8a58dc4d70d8cd97541f5c39869406145193b957d00a03b66070944928' },
  ],
} as const;
