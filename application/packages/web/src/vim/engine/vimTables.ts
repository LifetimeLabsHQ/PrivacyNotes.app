// Written by tools/harness/vim-tables/record.mjs from what Vim 9020858 answers: do not edit.

/** Vim's classes of characters, by the letters in the runs below. */
export const CLASS_NUMBERS = [0, 1, 2, 3, 8304, 8320, 10240, 12352, 12448, 19968, 44032];

/** Runs of characters of one class: how far on each begins, in base 36, and its class. */
export const CLASS_RUNS = [
  "1B8A1BmA1BfCaB7CqB4C1B1CqB11A1BkC1BaCjiB1C8B1CcyB6C15B1C1gB1C1B1C2B1C1bB2CnB1CeB1C3B1C22B4C2uB1C17BeCgmB2CaB1Cw3B1C2iB1CaB2C4oBfC13B4C1zB1C5gB6C4rB1Ch1B8ClgB2ChA1CqB2C26B3C1zB2C4dB",
  "9CzBbC1klAcBsA2B5A1BcD1BcD1BlA1BgEgFlCbB3mD1BmD1B2iD6BfD2Ba7D2BcD1B4mD1BpDbB4D3B5jD1B6fD2BaD1B9D1B1mD4B1D5B9D1B2D1B2D2B2D1B4D1B2D1B1D2B2D1B3D1B3D2B8D3B5D1B1D1B5DcBbD2B2D1B1D2B1D1Bi",
  "D1B2D2BiD6B1D1B1D2B3D2B5D1B2D2B4D2BbD2B5D2B2D1B5D2B1D1B1D2BkD2B5D6B1D4B2D1B4D1B2D1B2D6B1D1B2D1B1D1B1D1B6D1B3D1B6D1BaD2BfD1B2D1B4D1B1D1B4D3B1D1BbD2B1cD3B9D1BeD1BeD1B1sG74B1gD2B2rC1r",
  "B4CwB2C7bD3CjD2C1fD1C4D1CiyB3kCaoA1BwCfD1CcD1C2H2oI2oCbbD1C1D1C2uJlj4C2dcK8mcC6l8Je8CfyB2C6oB1oC44BgCaB7CqB6CqBbC157eBggCc0BsgC4qoB4D1B5mD1B4gD2BcD2BeD1B2DaB23DqB1D2BnD1BkD1B2D9BlD",
  "2B4uDyB2D34B2D2B1D3B2D2bB2D3B1D7bB1D1rBbD6B1DoB7D2B2D8BcD1B2D4B2D1B4D2BdD2B2D1B8D2B9D1B5D3BcD3B8D3B2D1B1D1B4D1B6D1B3D1B6D2eB1cD1yB5D8B2D3B4DaB3D1B1D2B3D1B2DaB6bDcB4D1B7vD1bB1DaB1D5",
  "5C34DdC3D9C7D1aC1D7C8DeC4D9C7D9CzrJwyoCwJ3dsCcm8Jf4C",
].join('');

/** Runs one (A) or two (B) cells wide, or that vim cannot show (C). */
export const WIDTH_RUNS = [
  "1C4fA19rC1A1yoB2oA1bfC4A1ksC5AqC5A1dCgAiyB2AdB2A5aBbA4B3A5jB1A8qB2AlB2A7B1AiB8AgBcA17B1AaB6A3B1AdB1A8B2AhB2A5B2A2B1A5B2A1B1A1B2AkB2A5B4A1B1A1B4A2B1A7B1A4B4AqB1AzB1A1B1A4B3A1B1A1pB3",
  "AoB1AeB1AacB2AdhB2A1fB1A4B1AmiBqA1B2hAcB5yAqB27A2B2eA2B2vA5B17A1B2mA1B2eA9B1cA1B14A8BmkdA3B1jAwpBtAhvB8mcA6l8Be8AlsBaAmBzA1BjA1B4A43C1A1B2oA3jB7AiC3A2C2Am3kB4AcB2AeB4qgA8ByeA15BaA6",
  "w7B4A1B7A1B2A1B83AfB1AtB3A2B1AeB4A8Bb0A6boB2fA9BnA5n1B1A5mB1A4gBqA4B1A2BaA23BtAdB18A4B9A7B2AeB6A4aByA2B34A2B2A1B3A2B2bA2B3A1B7bA1B1rAbB6A1BoA7B2A2B8AcB1A2B4A2B1A4B2AdB2A2B1A8B2A9B1",
  "A5B3AcB3A8B3A2B1A1B1A4B1A6B1A3B1A6B2eA1cB1yA5B8A2B3A4BaA3B1A1B2A3B1A2BaA6bBcA4B1A7vB1bA1BaA1B55A34BdA3BaA5B1kA7BfA2BbA6B9AzrB1ekeA2B1ekeA",
].join('');

/** Digraphs: the first character of a run in base 36, then two keys for each. */
export const DIGRAPHS = [
  "1 SHSXEXETEQAKBLBSHTNU a LFVTFFCRSOSIDLD1D2D3D4NKSYEBCNEMSBECFSGSRSUSSP z NbDO 1s At 2j <(//)>'> 2o '! 3f (!!!!)'?DTPAHOBHNHINNLSAESHSHJVSPDPURIS2S3DCP1P2TSCCMWSGEGSSGCSCCISTOCPMAC",
  "NS!I 4h ~!Ct 4i c|Pd 4j $$Cu 4k oxYe 4l Y-BB 4m ||SE':Co 4p cO-a<<NO 4s -,--Rg'm 4v -=DG 4w ~o+-2S 4y 223S 4z 33''MyPI 52 pp.M 53 ~.',1S 55 11-o>>141234?I 5b ~?A! 5c A`A'A> 5e A^A?",
  " 5f A~A: 5g A\"AA 5h A@AEC,E! 5k E`E'E> 5m E^E: 5n E\"I! 5o I`I'I> 5q I^I: 5r I\"D-N? 5t N~O! 5u O`O'O> 5w O^O? 5x O~O:*X 5z /\\O/U! 61 U`U'U> 63 U^U:Y'TH 66 Ipssa! 68 a`a'a> 6a a^a? 6",
  "b a~a: 6c a\"aa 6d a@aec,e! 6g e`e'e> 6i e^e: 6j e\"i! 6k i`i'i> 6m i^i:d-n? 6p n~o! 6q o`o'o> 6s o^o? 6t o~o:-:o/u! 6x u`u'u> 6z u^u:y'thy: 73 y\"A-a-A(a(A;a;C'c'C>c>C.c.C<c<D<d<D/d/",
  "E-e-E(e(E.e.E;e;E<e<G>g>G(g(G.g.G,g,H>h>H/h/I?i?I-i-I(i(I;i;I.i.IJijJ>j>K,k,kkL'l'L,l,L<l<L.l.L/l/N'n'N,n,N<n<'nNGngO-o-O(o(O\"o\"OEoeR'r'R,r,R<r<S's'S>s>S,s,S<s<T,t,T<t<T/t/U?u?U-u-",
  "U(u(U0u0U\"u\"U;u;W>w>Y>y>Y:Z'z'Z.z.Z<z< bk O9o9OIoi bq yr bz U9u9 c5 Z/z/ED ct A<a<I<i<O<o<U<u< da A1a1A7a7A3a3G/g/G<g<K<k<O;o;O1o1EZezj< dw G'g' jj ;S jr '< k8 '('.'0'; kd '\" p2 A%",
  " p4 E%Y%I% p8 O% pa U%W%i3A*B*G*D*E*Z*Y*H*I*K*L*M*N*C*O*P*R* pv S*T*U*F*X*Q*W*J*V*a%e%y%i%u3a*b*g*d*e*z*y*h*i*k*l*m*n*c*o*p*r**ss*t*u*f*x*q*w*j*v*o%u%w% rc 'G,GT3t3M3m3K3k3P3p3 s4 ",
  "'%j3 sh IOD%G%IEDSIIYIJ%LJNJTsKJ su V%DZA=B=V=G=D=E=Z%Z=I=J=K=L=M=N=O=P=R=S=T=U=F=H=C=C%S%Sc=\"Y=%\"JEJUJAa=b=v=g=d=e=z%z=i=j=k=l=m=n=o=p=r=s=t=u=f=h=c=c%s%sc='y=%'jejuja up iod%g%ie",
  "dsiiyij%ljnjtskj v2 v%dz v6 Y3y3 ve O3o3 vm F3f3V3v3 w0 C3c3 wg G3g3 15c A+B+G+D+H+W+Z+X+TjJ+K%K+L+M%M+N%N+S+E+P%P+ZjZJQ+R+ShT+ 170 ,+ 17f ;+ 17j ?+ 17l H'aMaHwHahyHa+b+tmt+tkg+hkx",
  "+d+dkr+z+s+snc+ddtjzHe+i+ 18g ++f+q+k+l+m+n+h+w+j+y+:+\"+=+/+'+1+3+0+ 19s aS 1a6 p+ 1b8 v+ 1bj gf 1dc 0a1a2a3a4a5a6a7a8a9a 5xe B.b. 5xi B_b_ 5xm D.d. 5xq D_d_D,d, 5y6 F.f.G-g-H.h. 5",
  "ye H:h:H,h, 5yo K'k' 5ys K_k_ 5yy L_l_ 5z2 M'm'M.m. 5z8 N.n. 5zc N_n_ 5zo P'p'P.p.R.r. 5zy R_r_S.s. 60a T.t. 60e T_t_ 60s V?v? 60w W! 60w W`w! 60x w`W'w'W:w:W.w. 616 X.x.X:x:Y.y.Z>",
  "z> 61g Z_z_h_t:w0y0 61u A2a2 62i E2e2E?e? 62w I2i2 632 O2o2 63q U2u2 642 Y! 642 Y`y! 643 y` 646 Y2y2Y?y? 64g ;',';!,!?;?,!:?: 6bm 1N1M3M4M6M 6bt 1T1H 6c0 -1 6c3 -N-M-3!2=2'6'9.99'\"",
  "6\"9:99\"/-/=oo 6cl ..,. 6cw %0 6cy 1'2'3'1\"2\"3\"Ca<1>1:X 6da '- 6dg /f 6dz 4' 6eo 0S 6es 4S5S6S7S8S9S+S-S=S(S)SnS0s1s2s3s4s5s6s7s8s9s+s-s=s(s)s 6g4 Li 6g7 Pt 6g9 W= 6gc =e 6gc Eu 6gt",
  " =R 6gt =P 6ir oC 6it co 6ix oF 6ja N0PO 6ji Rx 6jk SM 6jm TM 6jq Om 6jv AO 6kz 132315253545165618385878 6lc 1R2R3R4R5R6R7R8R9RaRbRcR 6ls 1r2r3r4r5r6r7r8r9rarbrcr 6mo <--!->-v<>UD ",
  "6og <= 6oi => 6ok == 6ps FA 6pu dPTE 6px /0DENB(- 6q3 -) 6q7 *P 6q9 +Z-2-+ 6qf *-ObSbRT 6ql 0(00-L-V 6qt PP 6qv ANOR(U)UInDI 6r2 Io 6r8 .::.:R:: 6rg ?1 6ri CG 6rn ?- 6rp ?= 6rs ?2 ",
  "6rw =? 6s0 .= 6s3 HI 6sg !==3 6sk =<>= 6sq <**> 6su !<!> 6te (C)C 6ti (_)_ 6u1 0.02 6ud -T 6v9 .P 6we :3.3 6wy Eh 6x4 <7>77<7> 6xc NI 6xe (A 6xh TR 6xs IuIl 74z Vs 75s 1h3h2h4h 75y",
  " 1j2j3j4j 77s 1.2.3.4.5.6.7.8.9. 7b4 hhHHvvVV3-3_3!3/4-4_4!4/drdRDrDRdldLDlLDuruRUrURuluLUlULvrvR 7c0 Vr 7c3 VRvlvL 7c8 Vl 7cb VLdh 7cf dHDh 7cj DHuh 7cn uHUh 7cr UHvh 7cv vH 7cy V",
  "h 7d7 VH 7e9 FDBD 7eo TB 7es LB 7ew FB 7f0 lB 7f4 RB.S:S?S 7fk fSOSRORrRFRYRHRZRKRXsB 7fw SROr 7g2 UTuT 7g6 PRTr 7gc DtdT 7gg PLTl 7gm DbDw 7gq LZ0m 7gu 0o0M0L0R 7h4 SnIc 7he FdBd ",
  "7id *2*1 7j0 <H 7j2 >H 7ju 0u0USU 7k0 Fm 7k2 Ml 7kw cScHcDcC 7l5 MdM8M2 7l9 MbMxMX 7pv OK 7pz XX 7q8 -X 7vs <[]> 9hc IS,_._+\"+_*_;_0_<//><+>+<'>'<\">\"(\")\"=T=_(')'(I)I 9i4 -? 9j5 A5a",
  "5I5i5U5u5E5e5O5o5kagakigikugukegekogosazasizisuzusezesozotadatiditUtudutedetodonaninunenohabapahibipihubupuhebepehobopomamimumemoyAyayUyuyOyorarirurerowAwawiwewon5vu 9ln \"505*5+5 9",
  "lt a6A6i6I6u6U6e6E6o6O6KaGaKiGiKuGuKeGeKoGoSaZaSiZiSuZuSeZeSoZoTaDaTiDiTUTuDuTeDeToDoNaNiNuNeNoHaBaPaHiBiPiHuBuPuHeBePeHoBoPoMaMiMuMeMoYAYaYUYuYOYoRaRiRuReRoWAWaWiWeWoN6VuKAKEVaViV",
  "eVo.6-6*6+6 9ol b4p4m4f4d4t4n4l4g4k4h4j4q4x4zhchshr4z4c4s4a4o4e4 9pa aieiauouanenaNeNeri4u4iuv4nGgn 9wg 1c2c3c4c5c6c7c8c9c 1dkw fffifl 1dl1 ftst",
].join('');
