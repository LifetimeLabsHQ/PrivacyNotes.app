/**
 * IT: towns of 5,000 people or more with their region and postal codes
 * (GeoNames, CC BY 4.0, adapted), and given and family names (Wikidata,
 * CC0). Built by tools/build-persona-countries.mjs; generated, do not edit by
 * hand. Spec: docs/contrib/personas.md (section 16)
 */

/** One town per line: name, region, postal codes (comma-separated), and the
 *  language region where the country has several. */
export const TOWNS = `Palermo|PA|90100,90125,90131,90136,90141,90146
Bologna|BO|40100,40123,40126,40131,40134,40137
Bari|BA|70100,70122,70124,70126,70128,70130
Catania|CT|95100,95122,95124,95126,95128,95130
Verona|VR|37100,37123,37127,37131,37135,37139
Messina|ME|98100,98128,98136,98144,98152,98160
Trieste|TS|34100,34125,34130,34136,34141,34146
Brescia|BS|25100,25122,25125,25128,25131,25134
Taranto|TA|74100,74121,74122,74123
Parma|PR|43100,43121,43122,43124,43125,43126
Prato|PO|59100
Modena|MO|41100,41121,41122,41124,41125,41126
Reggio Calabria|RC|89100,89122,89125,89128,89130,89133
Livorno|LI|57100,57121,57123,57124,57126,57127
Cagliari|CA|09100,09122,09124,09126,09128,09130
Rimini|RN|47900,47921,47922,47923,47924
Mestre|VE|30171,30172,30173,30174,30175
Foggia|FG|71100,71121,71122
Ferrara|FE|44121,44122,44123,44124
Salerno|SA|84100,84122,84125,84128,84130,84133
Monza|MB|20900
Siracusa|SR|96100
Bergamo|BG|24100,24121,24123,24125,24126,24128
Trento|TN|38100,38121,38122,38123
Perugia|PG|06100,06122,06125,06128,06130,06133
Pescara|PE|65100,65121,65123,65125,65127,65129
Forlì|FC|47121,47122
Vicenza|VI|36100
Terni|TR|05100
Pisa|PI|56100,56121,56123,56124,56126,56127
Bolzano|BZ|39100
Piacenza|PC|29100,29121,29122
Novara|NO|28100
Arezzo|AR|52100
Udine|UD|33100
Andria|BT|76123
Cesena|FC|47023
La Spezia|SP|19100,19122,19125,19132,19134,19137
Barletta|BT|76121
Alessandria|AL|15100,15121
Sassari|SS|07100
Ancona|AN|60100,60121,60123,60125,60127,60129
Guidonia Montecelio|RM|00012
Brindisi|BR|72100
Treviso|TV|31100
Torre del Greco|NA|80059
Como|CO|22100
Busto Arsizio|VA|21052
Sesto San Giovanni|MI|20099
Lucca|LU|55100
Pozzuoli|NA|80078
Ravenna|RA|48100
Fiumicino|RM|00054
Lecce|LE|73100
Varese|VA|21100
Giugliano in Campania|NA|80014
Catanzaro|CZ|88100
Marsala|TP|91025
Pesaro|PU|61100,61121,61122
Latina|LT|04100
Cinisello Balsamo|MI|20092
Gela|CL|93012
Aprilia|LT|04011
Asti|AT|14100
Ragusa|RG|97100
Casoria|NA|80026
Pistoia|PT|51100
Caserta|CE|81100
Cremona|CR|26100
Carpi|MO|41012
Altamura|BA|70022
Lamezia Terme|CZ|88046
Imola|BO|40026
Trapani|TP|91100
Castellammare di Stabia|NA|80053
Pavia|PV|27100
Massa|MS|54100
Crotone|KR|88900
Afragola|NA|80021
Cosenza|CS|87100
Caltanissetta|CL|93100
Viareggio|LU|55049
Savona|SV|17100
Fano|PU|61032
Grosseto|GR|58100
Matera|MT|75100
Acerra|NA|80011
Molfetta|BA|70056
Carrara|MS|54033
Benevento|BN|82100
Vigevano|PV|27029
Pianura|NA|80126
Legnano|MI|20025
Manfredonia|FG|71043
Foligno|PG|06034
Potenza|PZ|85100
Moncalieri|TO|10024
Cuneo|CN|12100
Bisceglie|BT|76011
Modica|RG|97015
Teramo|TE|64100
Cerignola|FG|71042
Trani|BT|76125
Siena|SI|53100
Portici|NA|80055
Ercolano|NA|80056
Montesilvano|PE|65015
Bagheria|PA|90011
Cava Dè Tirreni|SA|84013
Aversa|CE|81031
Velletri|RM|00049
Ponticelli|NA|80147
San Severo|FG|71016
Secondigliano|NA|80144
Bitonto|BA|70032
Mazara del Vallo|TP|91026
Vittoria|RG|97019
Gallarate|VA|21013
Rovigo|RO|45100
Marano di Napoli|NA|80016
Pordenone|PN|33170
Nettuno|RM|00048
Acireale|CT|95024
Campobasso|CB|86100
Scafati|SA|84018
Rivoli|TO|10098
Avellino|AV|83100
Nichelino|TO|10042
Civitavecchia|RM|00053
Settimo Torinese|TO|10036
Viterbo|VT|01100
Battipaglia|SA|84091
Rho|MI|20017
Sanremo|IM|18038
Chioggia|VE|30015
Lecco|LC|23900
Collegno|TO|10093
Corato|BA|70033
Paderno Dugnano|MI|20037
Paternò|CT|95047
Vercelli|VC|13100
San Benedetto del Tronto|AP|63074
Casalnuovo di Napoli|NA|80013
Cologno Monzese|MI|20093
Sesto Fiorentino|FI|50019
Nocera Inferiore|SA|84014
Misterbianco|CT|95045
San Giorgio a Cremano|NA|80046
Anzio|RM|00042
Soccavo|NA|80126
Scandicci|FI|50018
Frosinone|FR|03100
Chieti|CH|66100
Alcamo|TP|91011
Marino|RM|00047
Torre Annunziata|NA|80058
Biella|BI|13900
Seregno|MB|20831
Imperia|IM|18100
Civitanova Marche|MC|62012
Gravina in Puglia|BA|70024
Desio|MB|20832
San Donà di Piave|VE|30027
Ascoli Piceno|AP|63100
Faenza|RA|48018
Vasto|CH|66054
Capannori|LU|55012
Merano|BZ|39012
Lodi|LO|26900
Sciacca|AG|92019
Cascina|PI|56021
Marcianise|CE|81025
Cantù|CO|22063
Fondi|LT|04022
Rozzano|MI|20089
Rieti|RI|02100
Voghera|PV|27058
Caltagirone|CT|95041
Ciampino|RM|00043
Bassano del Grappa|VI|36061
Saronno|VA|21047
Avezzano|AQ|67051
Monopoli|BA|70043
Martina Franca|TA|74015
Quarto|NA|80010
Lissone|MB|20851
Monterotondo|RM|00015
Cesano Maderno|MB|20811
Jesi|AN|60035
Melito di Napoli|NA|80017
Sassuolo|MO|41049
Chieri|TO|10023
Grugliasco|TO|10095
Barra|NA|80147
Licata|AG|92027
Modugno|BA|70026
Nuoro|NU|08100
Aosta|AO|11100
Bollate|MI|20021
Carini|PA|90044
Arzano|NA|80022
Lanciano|CH|66034
Caivano|NA|80023
Barcellona Pozzo di Gotto|ME|98051
Maddaloni|CE|81024
Adrano|CT|95031
Gorizia|GO|34170
Empoli|FI|50053
Formigine|MO|41043
Alghero|SS|07041
Mugnano di Napoli|NA|80018
Ladispoli|RM|00055
Pioltello|MI|20096
Rovereto|TN|38068
Piombino|LI|57025
Casalecchio di Reno|BO|40033
Schio|VI|36015
Corsico|MI|20094
Venaria Reale|TO|10078
Francavilla Fontana|BR|72021
Casale Monferrato|AL|15033
Brugherio|MB|20861
Canicattì|AG|92024
Mira Taglio|VE|30034
Campi Bisenzio|FI|50013
Pagani|SA|84016
Abbiategrasso|MI|20081
Riccione|RN|47838
Agrigento|AG|92100
Somma Vesuviana|NA|80049
Lucera|FG|71036
Mascalucia|CT|95030
Favara|AG|92026
Limbiate|MB|20812
Milazzo|ME|98057
Santa Maria Capua Vetere|CE|81055
Castelvetrano|TP|91022
Oristano|OR|09170
Angri|SA|84012
Crema|CR|26013
Grottaglie|TA|74023
Verbania|VB|28922
San Giuliano Milanese|MI|20098
Termoli|CB|86039
Terracina|LT|04019
Senigallia|AN|60019
Massafra|TA|74016
Pinerolo|TO|10064
Macerata|MC|62100
Conegliano|TV|31015
Augusta|SR|96011
Rosignano Marittimo|LI|57016
Marigliano|NA|80034
Canosa di Puglia|BT|76012
Frattamaggiore|NA|80027
San Paolo|BA|70123
Nardò|LE|73048
Monterusciello|NA|80078
Gragnano|NA|80054
Cernusco sul Naviglio|MI|20063
Sarno|SA|84087
Partinico|PA|90047
Cervia|RA|48015
Mondragone|CE|81034
Avola|SR|96012
Marghera|VE|30175
Formia|LT|04023
San Donato Milanese|MI|20097
Segrate|MI|20054
Piscinola|NA|80145
Manduria|TA|74024
Cisterna di Latina|LT|04012
San Giovanni Rotondo|FG|71013
Rapallo|GE|16035
Niscemi|CL|93015
San Giuseppe Vesuviano|NA|80047
Boscoreale|NA|80041
Triggiano|BA|70019
Camaiore|LU|55041
Monfalcone|GO|34074
Albano Laziale|RM|00041
Montebelluna|TV|31044
Chiavari|GE|16043
Gravina di Catania|CT|95030
Mesagne|BR|72023
San Miniato Basso|PI|56028
Parabiago|MI|20015
Comiso|RG|97013
Eboli|SA|84025
Romano Banco|MI|20090
Garbagnate Milanese|MI|20024
Novi Ligure|AL|15067
Falconara Marittima|AN|60015
Giussano|MB|20833
Scandiano|RE|42019
Terlizzi|BA|70038
Bresso|MI|20091
Bacoli|NA|80070
Castelfranco Veneto|TV|31033
Assemini|CA|09032
Villaricca|NA|80010
Belluno|BL|32100
Lainate|MI|20045
Marina di Carrara|MS|54033
Treviglio|BG|24047
Alba|CN|12051
Santeramo in Colle|BA|70029
Vittorio Veneto|TV|31029
Orta di Atella|CE|81030
Mola di Bari|BA|70042
Aci Catena|CT|95022
Gioia del Colle|BA|70023
Ostuni|BR|72017
Giarre|CT|95014
Ventimiglia|IM|18039
Lentini|SR|96016
Nola|NA|80035
Bra|CN|12042
Ruvo di Puglia|BA|70037
Pompei|NA|80045
Miano|NA|80131,80145
Casa Santa|TP|91016
San Giovanni a Teduccio|NA|80146
Rossano Stazione|CS|87067
Sora|FR|03039
Qualiano|NA|80019
Lumezzane|BS|25065
Putignano|BA|70017
Ivrea|TO|10015
Seriate|BG|24068
Copertino|LE|73043
Nocera Superiore|SA|84015
Ottaviano|NA|80044
Cesano Boscone|MI|20090
Bagnoli|NA|80124
Selargius|CA|09047
Fabriano|AN|60044
San Sebastiano|BS|25065
Muggiò|MB|20835
Biancavilla|CT|95033
Chivasso|TO|10034
Carmagnola|TO|10022
Enna|EN|94100
Termini Imerese|PA|90018
Volla|NA|80040
Quattromiglia|CS|87036
Dalmine|BG|24044
Tortona|AL|15057
Seveso|MB|20822
Vimercate|MB|20871
Meda|MB|20821
Desenzano del Garda|BS|25015
Conversano|BA|70014
Palma di Montechiaro|AG|92020
Mariano Comense|CO|22066
Carbonara di Bari|BA|70131
Fasano|BR|72015
Magenta|MI|20013
Valdagno|VI|36078
Città di Castello|PG|06012
Massarosa|LU|55054
Vignola|MO|41058
San Lazzaro|BO|40068
Pomezia|RM|00071
Nova Milanese|MB|20834
Floridia|SR|96014
San Cataldo|CL|93017
San Giovanni la Punta|CT|95037
Tivoli|RM|00019
Cecina|LI|57023
Mogliano Veneto|TV|31021
Noicattaro|BA|70016
Monreale|PA|90046
Fidenza|PR|43036
Castel Volturno|CE|81030
Mondovì|CN|12084
Orbassano|TO|10043
Poggibonsi|SI|53036
Porto Torres|SS|07046
Legnago|VR|37045
Cardito|NA|80024
Lugo|RA|48022
Arzignano|VI|36071
Cassano Magnago|VA|21012
Follonica|GR|58022
San Nicola la Strada|CE|81020
Thiene|VI|36016
Francavilla al Mare|CH|66023
Sulmona|AQ|67039
Cassino|FR|03043
Guidonia|RM|00012
Tor Lupara|RM|00013
Colleferro|RM|00034
Palo del Colle|BA|70027
Senago|MI|20030
Casal di Principe|CE|81033
Genzano di Roma|RM|00045
Acquaviva delle Fonti|BA|70021
Pachino|SR|96018
Giulianova|TE|64021
Sarzana|SP|19038
Borgomanero|NO|28021
Castrovillari|CS|87012
Monserrato|CA|09042
Cornaredo|MI|20007
San Giovanni Lupatoto|VR|37057
Frascati|RM|00044
Cormano|MI|20032
Viadana|MN|46019
Trezzano sul Naviglio|MI|20090
Sambiase|CZ|88046
Gaeta|LT|04024
Novate Milanese|MI|20026
Rosolini|SR|96019
Galatina|LE|73013
Pontedera|PI|56025
Poggiomarino|NA|80040
Trecate|NO|28069
Casarano|LE|73042
Sabaudia|LT|04016
Spoleto|PG|06049
Vibo Valentia|VV|89900
Sondrio|SO|23100
Giovinazzo|BA|70054
Gallipoli|LE|73014
Misilmeri|PA|90036
Arese|MI|20044
Marina di Massa|MS|54100
Bronte|CT|95034
Villabate|PA|90039
Gorgonzola|MI|20064
Cesenatico|FC|47042
Pietrasanta|LU|55045
Fossano|CN|12045
Gioia Tauro|RC|89013
Montevarchi|AR|52025
Monselice|PD|35043
Casavatore|NA|80020
Ischia|NA|80077
Palmi|RC|89015
Castiglione delle Stiviere|MN|46043
San Mauro Torinese|TO|10099
Noto|SR|96017
Casamassima|BA|70010
Abano Terme|PD|35031
Ischia Porto|NA|80077
Sestu|CA|09028
Cento|FE|44042
Pozzallo|RG|97016
Grottaferrata|RM|00046
Fermo|FM|63900
Melzo|MI|20066
Montecatini-Terme|PT|51016
Grumo Nevano|NA|80028
Acqui Terme|AL|15011
Cercola|NA|80040
Domodossola|VB|28845
Arpino|NA|80026
Piazza Armerina|EN|94015
Rutigliano|BA|70018
Ribera|AG|92016
Bellaria-Igea Marina|RN|47814
San Vito dei Normanni|BR|72019
Aci Castello|CT|95021
Romano di Lombardia|BG|24058
Montemurlo|PO|59013
Ariccia|RM|00072
Portogruaro|VE|30026
Ciriè|TO|10073
Mirandola|MO|41037
San Giovanni in Fiore|CS|87055
San Bonifacio|VR|37047
Agropoli|SA|84043
Riva del Garda|TN|38066
Paolo VI|TA|74100
Castelfranco Emilia|MO|41013
Valenza|AL|15048
Fornacelle|PO|59013
Torvaianica|RM|00071
Tradate|VA|21049
Terzigno|NA|80040
San Salvo|CH|66050
Albenga|SV|17031
Ardea|RM|00040
Vimodrone|MI|20055
Trentola-Ducenta|CE|81038
Mentana|RM|00013
Nerviano|MI|20014
Sestri Levante|GE|16039
Este|PD|35042
Torremaggiore|FG|71017
Isernia|IS|86170
Piossasco|TO|10045
San Miniato|PI|56028
Savigliano|CN|12038
Adelfia|BA|70010
Melegnano|MI|20077
Arcore|MB|20862
Orta Nova|FG|71045
Scordia|CT|95048
Sacile|PN|33077
Osimo|AN|60027
Alpignano|TO|10091
Porto Empedocle|AG|92014
Suzzara|MN|46029
San Felice A Cancello|CE|81027
Bareggio|MI|20008
Bovisio-Masciago|MB|20813
Roseto degli Abruzzi|TE|64026
Saluzzo|CN|12037
Ceglie Messapica|BR|72013
Tolentino|MC|62029
Albignasego|PD|35020
Erba|CO|22036
Caronno Pertusella|VA|21042
Ghedi|BS|25016
Belpasso|CT|95032
Minturno|LT|04026
Palagonia|CT|95046
Cattolica|RN|47841
Ginosa|TA|74013
Scicli|RG|97018
Valenzano|BA|70010
Sezze|LT|04018
Castel Maggiore|BO|40013
San Giovanni Valdarno|AR|52027
Forio|NA|80075
Zola Predosa|BO|40069
Cordenons|PN|33084
Sava|TA|74028
Villafranca di Verona|VR|37069
Cerveteri|RM|00052
Bressanone|BZ|39042
San Nicandro Garganico|FG|71015
Sinnai|CA|09048
San Giovanni in Persiceto|BO|40017
Oderzo|TV|31046
Salsomaggiore Terme|PR|43039
Lido|VE|30126
Galliate|NO|28066
Siderno|RC|89048
Correggio|RE|42015
Porto San Giorgio|FM|63822
Chiari|BS|25032
Frattaminore|NA|80020
Malnate|VA|21046
Capua|CE|81043
Carate Brianza|MB|20841
Palagiano|TA|74019
Noci|BA|70015
Carugate|MI|20061
Todi|PG|06059
Brusciano|NA|80031
Bussolengo|VR|37012
Mirano|VE|30035
Corigliano Scalo|CS|87064
Villanova|RM|00012
Rocca di Papa|RM|00040
Montichiari|BS|25018
Settimo Milanese|MI|20019
Darfo Boario Terme|BS|25047
Palestrina|RM|00036
Concorezzo|MB|20863
Carlentini|SR|96013
Castelfidardo|AN|60022
Omegna|VB|28887
Somma Lombardo|VA|21019
Cirò Marina|KR|88811
Ceccano|FR|03023
Breo|CN|12084
Sorrento|NA|80067
Savignano sul Rubicone|FC|47039
Oria|BR|72024
Latiano|BR|72022
Palese|BA|70128
San Giorgio Ionico|TA|74027
Codogno|LO|26845
Grottammare|AP|63066
Agliana|PT|51031
Gussago|BS|25064
Agrate Brianza|MB|20864
Squinzano|LE|73018
Fucecchio|FI|50054
Cittadella|PD|35013
Maglie|LE|73024
Gubbio|PG|06024
Volpiano|TO|10088
Recanati|MC|62019
Castellaneta|TA|74011
Castellanza|VA|21053
Rescaldina|MI|20027
Samarate|VA|21017
Galatone|LE|73044
Trepuzzi|LE|73019
Cardano al Campo|VA|21010
Anguillara Sabazia|RM|00061
Lusciano|CE|81030
Santa Maria A Vico|CE|81028
Carovigno|BR|72012
Bovolone|VR|37051
Santa Marinella|RM|00058
Mortara|PV|27036
Veglie|LE|73010
Capurso|BA|70010
Cossato|BI|13836
Trinitapoli|BT|76015
Laterza|TA|74014
Statte|TA|74010
Corbetta|MI|20011
Vigonza|PD|35010
Calolziocorte|LC|23801
Leonforte|EN|94013
Villa San Giovanni|RC|89018
San Ferdinando di Puglia|BT|76017
Ispica|RG|97014
Tricase|LE|73039
Ponsacco|PI|56038
San Pietro Vernotico|BR|72027
Tremestieri Etneo|CT|95030
Casagiove|CE|81022
Leini|TO|10040
Porto Viro|RO|45014
Leverano|LE|73045
Feltre|BL|32032
Cesate|MI|20031
Piazza|BS|25064
Chiaravalle|AN|60033
Ospitaletto|BS|25035
Villasanta|MB|20852
Barrafranca|EN|94012
Busto Garolfo|MI|20038
Polignano a Mare|BA|70044
Caravaggio|BG|24043
San Leone Mosè|AG|92100
Ortona|CH|66026
Sarezzo|BS|25068
Figline Valdarno|FI|50063
Albino|BG|24021
Monteroni di Lecce|LE|73047
Pianezza|TO|10044
Malo|VI|36034
Apricena|FG|71011
Casandrino|NA|80025
Mottola|TA|74017
Saviano|NA|80039
Lavello|PZ|85024
Castellammare del Golfo|TP|91014
Melfi|PZ|85025
Merate|LC|23807
Valmontone|RM|00038
Pellaro|RC|89134
Porcia|PN|33080
Fontanafredda|PN|33074
Adria|RO|45011
Certaldo|FI|50052
Monte di Procida|NA|80070
Arona|NO|28041
Monsummano Terme|PT|51015
Lariano|RM|00076
Cerea|VR|37053
Grammichele|CT|95042
Rosarno|RC|89025
Travagliato|BS|25039
Vico Equense|NA|80069
Codroipo|UD|33033
Rezzato|BS|25086
Taggia|IM|18018
Varedo|MB|20814
Alzano Lombardo|BG|24022
Palma Campania|NA|80036
Casalpusterlengo|LO|26841
Rionero in Vulture|PZ|85028
Castelfiorentino|FI|50051
Oleggio|NO|28047
Paola|CS|87027
Dueville|VI|36031
Cicciano|NA|80033
Francofonte|SR|96015
Calenzano|FI|50041
Grumo Appula|BA|70025
Signa|FI|50058
San Vito al Tagliamento|PN|33078
San Marcellino|CE|81030
Silvi|TE|64028
Rosà|VI|36027
Ferentino|FR|03013
Bracciano|RM|00062
Progresso|BO|40013
Crispiano|TA|74012
Baronissi|SA|84081
Sansepolcro|AR|52037
Canegrate|MI|20039
Cassano delle Murge|BA|70020
Azzano Decimo|PN|33082
Piano di Sorrento|NA|80063
Stezzano|BG|24040
Brunico|BZ|39031
Cervignano del Friuli|UD|33052
Rovato|BS|25038
Manerbio|BS|25025
Olgiate Olona|VA|21057
Ponte San Nicolò|PD|35020
Teverola|CE|81030
Monte Argentario|GR|58019
Luino|VA|21016
Lonigo|VI|36045
Solaro|MI|20033
Pedara|CT|95030
Arco|TN|38062
Ravanusa|AG|92029
Zevio|VR|37059
Cerro Maggiore|MI|20023
Villa Adriana|RM|00019
Rubiera|RE|42048
Raffadali|AG|92015
Campodarsego|PD|35011
Tarquinia|VT|01016
Ronchi dei Legionari|GO|34077
Solofra|AV|83029
Pollena Trocchia|NA|80040
Menfi|AG|92013
Bagnolo Mella|BS|25021
Mazzarino|CL|93013
San Prisco|CE|81054
San Martino Buon Albergo|VR|37036
Caselle Torinese|TO|10072
Turi|BA|70010
Policoro|MT|75025
Spilimbergo|PN|33097
Civita Castellana|VT|01033
Pescantina|VR|37026
Sala Consilina|SA|84036
Priolo Gargallo|SR|96010
Riposto|CT|95018
Cinisi|PA|90045
Guastalla|RE|42016
Pieve Emanuele|MI|20072
Taurianova|RC|89029
Tavagnacco|UD|33010
Cefalù|PA|90015
Carpenedolo|BS|25013
Crispano|NA|80020
Pescia|PT|51017
Taviano|LE|73057
Giaveno|TO|10094
Pergine Valsugana|TN|38057
Varazze|SV|17019
Zagarolo|RM|00039
Lastra a Signa|FI|50055
Riesi|CL|93016
Montegranaro|FM|63812
Margherita di Savoia|BT|76016
Opera|MI|20073
Mercato San Severino|SA|84085
Lavagna|GE|16033
Mejaniga|PD|35010
Sorso|SS|07037
Fiano Romano|RM|00065
Bitetto|BA|70020
Surbo|LE|73010
Ficarazzi|PA|90010
Quartucciu|CA|09044
Venosa|PZ|85029
Castel San Giovanni|PC|29015
Borgaro Torinese|TO|10071
Concesio|BS|25062
Ponte San Pietro|BG|24036
Capoterra|CA|09012
Vetralla|VT|01019
Torre del Lago Puccini|LU|55049
Vieste|FG|71019
Arenzano|GE|16011
Piedimonte Matese|CE|81016
Pontecagnano|SA|84098
Santa Maria La Carità|NA|80050
Calvizzano|NA|80012
Baranzate|MI|20021
Osio Sotto|BG|24046
Montelupo Fiorentino|FI|50056
Alba Adriatica|TE|64011
Cologno al Serio|BG|24055
Borgo San Dalmazzo|CN|12011
Castel San Pietro Terme|BO|40024
Isola di Capo Rizzuto|KR|88841
Umbertide|PG|06019
Loano|SV|17025
Giffoni Valle Piana|SA|84095
Parete|CE|81030
Lentate sul Seveso|MB|20823
Rivarolo Canavese|TO|10086
Borgosesia|VC|13011
Matino|LE|73046
Lonate Pozzolo|VA|21015
San Martino di Lupari|PD|35018
Muggia|TS|34015
Biassono|MB|20853
Paullo|MI|20067
Nonantola|MO|41015
Chiampo|VI|36072
Nave|BS|25075
Sedriano|MI|20018
Camponogara|VE|30010
Bellizzi|SA|84092
Isola del Liri|FR|03036
Artena|RM|00031
Taurisano|LE|73056
Stradella|PV|27049
Bitritto|BA|70020
Trofarello|TO|10028
Bernalda|MT|75012
Olgiate Comasco|CO|22077
Castel Mella|BS|25030
Laives|BZ|39055
Villa Carcina|BS|25069
San Gennaro Vesuviano|NA|80040
Porto Tolle|RO|45018
Montefiascone|VT|01027
Alassio|SV|17021
Campi Salentina|LE|73012
Salò|BS|25087
Gricignano di Aversa|CE|81030
Macerata Campania|CE|81047
San Cesareo|RM|00030
Montesarchio|BN|82016
Noale|VE|30033
Locri|RC|89044
Nervi|GE|16167
Castano Primo|MI|20022
Morbegno|SO|23017
Casalmaggiore|CR|26041
Santena|TO|10026
Rivalta di Torino|TO|10040
Beccacivetta|VR|37060
Maniago|PN|33085
Novellara|RE|42017
Macomer|NU|08015
Arluno|MI|20004
Boscotrecase|NA|80042
Cameri|NO|28062
Martinsicuro|TE|64014
Porto Recanati|MC|62017
Alatri|FR|03011
Corleone|PA|90034
Spresiano|TV|31027
Montegrotto Terme|PD|35036
Induno Olona|VA|21056
Mandello del Lario|LC|23826
Procida|NA|80079
Belmonte Mezzagno|PA|90031
Partanna|TP|91028
Massa Lubrense|NA|80061
San Pancrazio Salentino|BR|72026
Nicosia|EN|94014
Vinovo|TO|10048
Leno|BS|25024
Cervinara|AV|83012
Ramacca|CT|95040
Trecastagni|CT|95039
Altavilla Vicentina|VI|36077
Creazzo|VI|36051
Lizzano|TA|74020
Gardone Val Trompia|BS|25063
Casteldaccia|PA|90014
Campobello di Licata|AG|92023
Gambettola|FC|47035
Villa Literno|CE|81039
Montignoso|MS|54038
Priverno|LT|04015
Terrasini|PA|90049
Orzinuovi|BS|25034
Casaluce|CE|81030
Celano|AQ|67043
Randazzo|CT|95036
Pontassieve|FI|50065
Campobello di Mazara|TP|91021
Castel Goffredo|MN|46042
Acri|CS|87041
Siano|SA|84088
Alfonsine|RA|48011
Botticino|BS|25082
Gerenzano|VA|21040
Mussomeli|CL|93014
Torre Santa Susanna|BR|72028
Quarrata|PT|51039
Capaci|PA|90040
Lurate Caccivio|CO|22075
Uboldo|VA|21040
Gualdo Tadino|PG|06023
Borgo San Lorenzo|FI|50032
Recco|GE|16036
Polistena|RC|89024
Melito di Porto Salvo|RC|89063
Capodrise|CE|81020
Albisola Superiore|SV|17011
Marsciano|PG|06055
Pero|MI|20016
Nembro|BG|24027
Terralba|OR|09098
Aradeo|LE|73040
Racale|LE|73055
Ovada|AL|15076
Pieve di Soligo|TV|31053
Trescine|AV|83012
Finale Ligure|SV|17024
Carmiano|LE|73041
Castelli Calepio|BG|24060
San Marzano sul Sarno|SA|84010
Altopascio|LU|55011
Paese|TV|31038
Forlimpopoli|FC|47034
Alberobello|BA|70011
Venafro|IS|86079
Mascali|CT|95016
Molinella|BO|40062
Cittanova|RC|89022
Santa Flavia|PA|90017
Paceco|TP|91027
Scalea|CS|87029
Fiuggi|FR|03014
Patti|ME|98066
Martano|LE|73025
Bedizzole|BS|25081
Fiume Veneto|PN|33080
San Valentino Torio|SA|84010
Cividale del Friuli|UD|33043
Trabia|PA|90019
Treviolo|BG|24048
Marostica|VI|36063
Sannicandro di Bari|BA|70028
Massa Lombarda|RA|48024
Castellarano|RE|42014
Lana|BZ|39011
Minervino Murge|BT|76013
Maranello|MO|41053
Zafferana Etnea|CT|95019
Castelletto Sopra Ticino|NO|28053
Gavirate|VA|21026
Anagni|FR|03012
Montescaglioso|MT|75024
Pulsano|TA|74026
Monteforte Irpino|AV|83024
San Sebastiano al Vesuvio|NA|80040
Racconigi|CN|12035
Cecchina|RM|00041
Avigliana|TO|10051
Ruffano|LE|73049
Marano Vicentino|VI|36035
Pavullo nel Frignano|MO|41026
Bernareggio|MB|20881
Usmate-Velate|MB|20865
Finale Emilia|MO|41034
Rocca Priora|RM|00079
Verano Brianza|MB|20843
Crevalcore|BO|40014
Bordighera|IM|18012
Locate di Triulzi|MI|20085
Venturina|LI|57021
Cislago|VA|21040
Cermenate|CO|22072
Bellinzago Novarese|NO|28043
Cavarzere|VE|30014
Atripalda|AV|83042
Castenaso|BO|40055
Budrio|BO|40054
Cairo Montenotte|SV|17014
Martinengo|BG|24057
Amantea|CS|87032
San Marzano di San Giuseppe|TA|74020
Cavriago|RE|42025
Copparo|FE|44034
Latisana|UD|33053
Porto Santo Stefano|GR|58019
Roncadelle|BS|25030
Matelica|MC|62024
Besozzo|VA|21023
Ugento|LE|73059
Villalba|RM|00012
Capriolo|BS|25031
Canelli|AT|14053
Vignate|MI|20052
Lerici|SP|19032
Ittiri|SS|07044
Marconia|MT|75015
Aragona|AG|92021
Dolianova|CA|09041
San Vendemiano|TV|31020
Spilamberto|MO|41057
Conselve|PD|35026
Parabita|LE|73052
Magnago|MI|20020
Camposampiero|PD|35012
Ferrandina|MT|75013
Costa Volpino|BG|24062
Pieve a Nievole|PT|51018
Soresina|CR|26015
Scorzè|VE|30037
Mirto|CS|87060
Concordia Sagittaria|VE|30023
San Severino Marche|MC|62027
Valeggio sul Mincio|VR|37067
Nizza Monferrato|AT|14049
Corridonia|MC|62014
Sorisole|BG|24010
Garlasco|PV|27026
Gonzaga|MN|46023
Cuorgnè|TO|10082
Santa Lucia di Piave|TV|31025
Turate|CO|22078
San Giorgio del Sannio|BN|82018
Bagnacavallo|RA|48012
Sortino|SR|96010
Bussero|MI|20041
Pessano Con Bornago|MI|20042
Torri di Quartesolo|VI|36040
Bagnara Calabra|RC|89011
Salice Salentino|LE|73015
San Nicolò a Trebbia|PC|29010
Cesa|CE|81030
Besana in Brianza|MB|20842
Frignano|CE|81030
Montecchio Emilia|RE|42027
Trescore Balneario|BG|24069
Pietra Ligure|SV|17027
Toritto|BA|70020
Inverigo|CO|22044
Mercato|SA|84095
Calcinato|BS|25011
Erchie|BR|72020
Trebisacce|CS|87075
Borgosatollo|BS|25010
Cogliate|MB|20815
Trecase|NA|80040
Sesto Calende|VA|21018
La Loggia|TO|10040
Santa Margherita Ligure|GE|16038
Col San Martino|TV|31010
Casorate Primo|PV|27022
Broni|PV|27043
Bovalino Superiore|RC|89034
Ponte a Ema|FI|50126
Dolo|VE|30031
Comacchio|FE|44022
Gessate|MI|20060
Fino Mornasco|CO|22073
Centobuchi|AP|63076
Lugagnano|VR|37060
Brandizzo|TO|10032
San Mauro Pascoli|FC|47030
Itri|LT|04020
Palazzolo Acreide|SR|96010
Tirano|SO|23037
Isola della Scala|VR|37063
Gorla Minore|VA|21055
Casarsa della Delizia|PN|33072
Castiglion Fiorentino|AR|52043
Portoferraio|LI|57037
Molinetto|BS|25080
Castelfranco di Sotto|PI|56022
Castenedolo|BS|25014
Pianoro|BO|40065
Cariati|CS|87062
Soliera|MO|41019
San Giuseppe Jato|PA|90048
Camisano Vicentino|VI|36043
Vaiano|PO|59021
Druento|TO|10040
Aviano|PN|33081
San Vittore Olona|MI|20028
Gassino Torinese|TO|10090
Cave|RM|00033
Mozzate|CO|22076
Castelleone|CR|26012
Lonato|BS|25017
Oggiono|LC|23848
Santa Maria Maddalena|RO|45030
Santo Stefano di Magra|SP|19037
Succivo|CE|81030
Vittuone|MI|20009
Lequile|LE|73010
Coccaglio|BS|25030
Laveno|VA|21014
Villafranca Tirrena|ME|98049
Siniscola|NU|08029
Casapulla|CE|81020
Carrara San Giorgio|PD|35020
Torre Boldone|BG|24020
Santhià|VC|13048
Tolmezzo|UD|33028
Noceto|PR|43015
Bruino|TO|10090
Piovene Rocchette|VI|36013
Castelnuovo Rangone|MO|41051
Pogliano Milanese|MI|20005
Cutrofiano|LE|73020
Montoro Superiore|AV|83025
Clusone|BG|24023
Elmas|CA|09030
San Pietro in Casale|BO|40018
Mottella|MN|46030
Casamicciola Terme|NA|80074
Gattinara|VC|13045
Montagnana|PD|35044
Cuggiono|MI|20012
Pontecorvo|FR|03037
Vado Ligure|SV|17047
Collecchio|PR|43044
Santa Teresa di Riva|ME|98028
Cutro|KR|88842
Inzago|MI|20065
Montecorvino Rovella|SA|84096
Selvazzano Dentro|PD|35030
Cavallino|LE|73020
Lesmo|MB|20855
Casale sul Sile|TV|31032
Gambolò|PV|27025
Acate|RG|97011
Pizzo|VV|89812
Assago|MI|20057
Urgnano|BG|24059
Ponte nelle Alpi|BL|32014
Trebaseleghe|PD|35010
Vigliano Biellese|BI|13856
Novoli|LE|73051
Farra di Soligo|TV|31010
Serra Riccò|GE|16010
La Maddalena|CA|09012
Iesolo|VE|30016
Bosa|OR|08013
Ponte Cingoli|BS|25050
Poggio A Caiano|PO|59016
Naro|AG|92028
Montecorvino Pugliano|SA|84090
Sferracavallo|PA|90148
Militello in Val di Catania|CT|95043
Sarmeola|PD|35030
Salemi|TP|91018
Tombolo|PD|35019
San Giovanni Gemini|AG|92020
Lomazzo|CO|22074
Ozieri|SS|07014
Candelo|BI|13878
Marina di Schiavonea|CS|87064
Peschiera del Garda|VR|37019
Marina di Cerveteri|RM|00052
Santa Maria degli Angeli|PG|06081
Capriate San Gervasio|BG|24042
Cabras|OR|09072
Santa Croce Camerina|RG|97017
Castegnato|BS|25045
Bagnolo in Piano|RE|42011
Mori|TN|38065
Forte dei Marmi|LU|55042
Cornedo Vicentino|VI|36073
Musile di Piave|VE|30024
Arcisate|VA|21051
Verdellino|BG|24040
Striano|NA|80040
Agira|EN|94011
Brembate di Sopra|BG|24030
Sovico|MB|20845
Motta Visconti|MI|20086
Meta|NA|80062
Brisighella|RA|48013
Porto Potenza Picena|MC|62018
Mestrino|PD|35035
Noventa Vicentina|VI|36025
Curno|BG|24035
Rossano Veneto|VI|36028
Lazzate|MB|20824
Recale|CE|81020
Rovellasca|CO|22069
Castel Bolognese|RA|48014
Bondeno|FE|44012
Bovalino|RC|89034
Caorle|VE|30021
None|TO|10060
Rodengo-Saiano|BS|25050
Lacchiarella|MI|20084
Villa Guardia|CO|22079
Lendinara|RO|45026
Locorotondo|BA|70010
Bovezzo|BS|25073
Castelbuono|PA|90013
Valguarnera Caropepe|EN|94019
Casalgrande|RE|42013
Salzano|VE|30030
Mozzo|BG|24030
Portomaggiore|FE|44015
Villongo|BG|24060
Montalbano Jonico|MT|75023
Vedano al Lambro|MB|20854
Verdello|BG|24049
Castelnovo di Sotto|RE|42024
Origgio|VA|21040
Cabiate|CO|22060
Mercogliano|AV|83013
Basiglio|MI|20079
Flero|BS|25020
Portico di Caserta|CE|81050
Avella|AV|83021`;
export const WOMEN = 'Francesca|Maria|Laura|Anna|Chiara|Paola|Elena|Silvia|Giulia|Alessandra|Valentina|Sara|Federica|Daniela|Elisa|Cristina|Barbara|Roberta|Stefania|Claudia|Martina|Elisabetta|Antonella|Lucia|Alessia|Ilaria|Monica|Simona|Patrizia|Valeria|Giovanna|Alice|Giorgia|Marta|Marina|Eleonora|Angela|Beatrice|Manuela|Caterina|Michela|Gabriella|Veronica|Emanuela|Serena|Irene|Luisa|Cinzia|Tiziana|Sofia|Margherita|Cecilia|Rita|Sabrina|Annalisa|Carla|Arianna|Sonia|Benedetta|Donatella|Carlotta|Isabella|Raffaella|Rossella|Gaia|Nicoletta|Gloria|Nadia|Rosa|Giada|Giuseppina|Teresa|Susanna|Flavia|Erika|Carolina|Vittoria|Camilla|Emma|Mara|Giuliana|Loredana|Nicole|Linda|Sandra|Carmen|Simonetta|Bianca|Adriana|Letizia|Rosanna|Silvana|Eva|Greta|Anna Maria|Marianna|Cristiana|Franca|Virginia|Katia|Annamaria|Lara|Elenora|Enrica|Marzia|Marcella|Maria Grazia|Matilde|Agnese|Ludovica|Diana|Noemi|Erica|Renata|Vanessa|Costanza|Maddalena|Grazia|Carmela|Maria Teresa|Jessica|Miriam|Luciana|Clara|Adele|Aurora|Romina|Debora|Sabina|Angelica|Deborah|Ada|Lucrezia|Fabiana|Rachele|Antonietta|Sarah|Maria Cristina|Lidia|Rossana|Rebecca|Viviana|Maria Luisa|Concetta|Lorena|Anita|Mariangela|Marika|Graziella|Rosaria';
export const MEN = 'Andrea|Francesco|Alessandro|Paolo|Giuseppe|Stefano|Luca|Roberto|Antonio|Giovanni|Massimo|Matteo|Fabio|Davide|Alberto|Lorenzo|Michele|Carlo|Riccardo|Luigi|Federico|Daniele|Claudio|Mario|Maurizio|Simone|Nicola|Enrico|Vincenzo|Giorgio|Fabrizio|Mauro|Filippo|Gianluca|Pietro|Salvatore|Sergio|Gabriele|Franco|Angelo|Giacomo|Domenico|Tommaso|Leonardo|Emanuele|Mattia|Massimiliano|Dario|Alessio|Bruno|Diego|Edoardo|Guido|Giulio|Marcello|Raffaele|Gianni|Luciano|Christian|Giancarlo|Pasquale|Valerio|Vittorio|Jacopo|Sandro|Piero|Walter|Gaetano|Gianfranco|Enzo|Manuel|Renato|Ivan|Umberto|David|Cristiano|Mirko|Alex|Danilo|Alfredo|Flavio|Giuliano|Nicolò|Pierluigi|Cristian|Cesare|Daniel|Aldo|Antonino|Vito|Corrado|Silvio|Eugenio|Samuele|Adriano|Thomas|Lucio|Emiliano|Fausto|Gennaro|Fulvio|Rocco|Sebastiano|Michael|Emilio|Niccolò|Carmine|Tiziano|Ettore|Ciro|Ugo|Rosario|Giampaolo|Donato|Antonello|Ernesto|Alfonso|Saverio|Carmelo|Gianmarco|Ferdinando|Giampiero|Max|Armando|Cosimo|Graziano|Pierpaolo|Damiano|Guglielmo|Renzo|Gian|Silvano|Dino|Amedeo|Agostino|Mirco|Elio|Loris|Attilio|Livio|Mariano|Felice|Ivano|Patrick|Denis|Patrizio|Ezio|Gianluigi';
export const FAMILY: { all?: string; women?: string; men?: string } = { all: 'Rossi|Russo|Ferrari|Bianchi|Esposito|Romano|Giordano|Ricci|Colombo|Conti|Fontana|Gallo|De Luca|Galli|Costa|Rinaldi|Mancini|Bruno|Pellegrini|Longo|Greco|Martinelli|Marchetti|Rizzo|Marini|Fabbri|Marino|Barbieri|Moretti|Mariani|Bernardi|Caruso|Martini|Ferrara|Lombardi|De Angelis|Amato|Benedetti|Conte|Cattaneo|Farina|Messina|Coppola|Ferri|Gatti|Bruni|Valentini|Antonelli|Riva|Moro|Gori|Sala|Giuliani|Silvestri|Serra|Parisi|Montanari|Carbone|Donati|Basso|Baldini|Testa|Rizzi|Bernardini|Costantini|Morelli|Pagano|Vitale|Agostini|Zanetti|Viola|Alberti|Villa|Leone|Gentile|Lombardo|Palmieri|Neri|Basile|Molinari|Grassi|Palumbo|Ferretti|Locatelli|Valenti|Baldi|Di Stefano|Leonardi|Sorrentino|Giorgi|Carta|Monti|Mazza|Ricciardi|Milani|Piazza|Ceccarelli|Franco|Arena|Fusco|Guerra|Ruggeri|Spinelli|Giannini|Santoro|Romeo|Rocca|Vitali|Mantovani|Albanese|Martino|Negri|Guidi|Stella|Calabrese|Bianchini|Carrara|Castelli|Ruggiero|Bellini|Brambilla|Serafini|Poli|Barone|Bianco|Tedeschi|Innocenti|Sartori|Rossetti|Leoni|Ventura|Venturini|Sacchi|Bertolini|Biondi|Pozzi|Masi|Bartolini|Ferro|Borghi|Mazzoni|Gentili|Grasso|Marconi|Marchi|Corti' };
/** Very well-known people's names these lists can form, as keys (no accents, no
 *  capitals): a roll that lands on one rolls again (Wikidata, CC0; section 16.3). */
export const FAMOUS = 'aldo moro|alfredo di stefano|antonio conte|antonio costa|carla bruni|david villa|diego costa|enrico caruso|enzo ferrari|giovanni bellini|giovanni leone|giuliano amato|giuseppe conte|guglielmo marconi|mario monti|matteo ricci|paolo rossi|roberto mancini|sergio leone|sofia coppola|tommaso moro|vincenzo bellini';
