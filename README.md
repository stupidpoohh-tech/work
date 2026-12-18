# f(r,o)m

글쓴이가 문자를 선택·배열하며 의도하지 않게 만든 수학적 배열을 해체하고, 다른 차원에 배치해 관측하는 생성 조형 실험 환경입니다. 모든 처리는 브라우저 안에서 이루어지며 외부 API·서버·데이터베이스를 사용하지 않습니다.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run build
```

`dist/`는 정적 파일이므로 Cloudflare Pages에 그대로 배포할 수 있습니다(빌드 명령 `npm run build`, 출력 디렉터리 `dist`).

## 데이터 흐름

```
text ─encoding→ EncodedText ─mapping→ from / to 좌표 ─transformation(t)→ 현재 좌표 ─rendering→ GPU
                                                         observation(camera)은 좌표와 독립
```

| 모듈 | 역할 |
|---|---|
| `src/encoding/` | NFC 정규화, 코드포인트 분할, index·S·C·R·D·prev 계산, N-gram 단위 |
| `src/mapping/` | 7개 좌표 생성 함수, 인코딩값→축 바인딩, 정규화(linear·log·fixed) |
| `src/transformation/` | 좌표 보간, 보간 함수 레지스트리, 재생 상태(once·repeat·ping-pong) |
| `src/projection/` | 원근·직교 카메라, 정면·측면·상단·등각 관측, 맞춤·초기화 |
| `src/rendering/` | 공유 BufferAttribute 하나로 점·순차선·재귀선·강조를 그림 |
| `src/export/` | 인코딩 CSV·JSON, 실험 파일(JSON) 저장·불러오기, 텍스트 해시 |
| `src/state/` | 직렬화 가능한 `ExperimentConfig`와 변경 범위 단위 갱신 |
| `src/hyper/` | Phase 4: 4D 벡터·4×4 행렬, 6평면 회전, 4D 정규화, 4D 투영, 중첩 측정, 프리셋 |
| `src/ui/` | 좌측(텍스트·인코딩 표), 우측(변수), 하단(타임라인 / 4D 회전 트랜스포트) |

수학적 데이터(`EncodedText`, `Float32Array` 좌표)와 렌더링 객체(Three.js)는 분리되어 있습니다. 4D 회전, GLSL, 밀도 투영, 단면, 복셀, Marching Cubes, 3D 내보내기는 좌표 배열이나 `EncodedText`를 입력으로 받는 새 모듈로 추가할 수 있습니다.

## 인코딩 규칙

- NFC 정규화 후 유니코드 코드포인트 단위로 분할합니다. 한글은 완성형 음절이 한 단위입니다.
- 공백·문장부호·줄바꿈을 보존합니다. 코드포인트 값은 수치로 쓰지 않고 동일성 비교에만 씁니다.
- `S` 최초 등장 순서, `C` 누적 등장 횟수, `R` 직전 등장과의 거리, `D` 최초 등장과의 거리(최초 등장 시 R=D=0).
- `prev`는 직전 등장 위치(재귀선에 사용)입니다.
- 단위 길이 N(기본 1)을 바꾸면 연속 N문자 슬라이딩 윈도가 관측 단위가 됩니다.

검증: `ABACABA` → S `[1,2,1,3,1,2,1]`, C `[1,1,2,1,3,2,4]`, R `[0,0,2,0,2,4,2]`, D `[0,0,2,0,4,4,6]`.

## 공간 배열

모든 배열 함수는 같은 입력(인코딩 + `MappingParams`)을 받습니다. `o`는 order 값(기본 index), `W`는 폭(0이면 단위 수에서 자동)입니다.

| 배열 | index-only 규칙 |
|---|---|
| Linear | x = (o − c)·spacing, XY 평면에서 rotation만큼 회전 |
| Cartesian Grid | col = o mod W, row = ⌊o/W⌋ |
| Polar | θ = 2π(o mod W)/W, r = R + ⌊o/W⌋·spacing |
| Spiral | r = R + spacing·θ/2π, 곡선 위 간격 = spacing |
| Cylindrical | θ = 2π(o mod W)/W, 높이 = ⌊o/W⌋·spacing, r = R |
| Spherical | φ = acos(1 − 2(o+½)/n), θ = √(nπ)·φ, r = R |
| Cubic Grid | x = o mod W, z = ⌊o/W⌋ mod W, y = ⌊o/W²⌋ |

구조마다 basis를 `index only`(index만 사용) 또는 `S·C·R·D`(바인딩 적용)로 지정합니다. `S·C·R·D`에서는 order 값과 x·y·z·radial 변위에 인코딩값을 연결할 수 있으며, 변위는 정규화값 × amplitude입니다. `compare basis` 버튼은 같은 배열의 index-only ⇄ S·C·R·D 사이 변환을 설정합니다.

정규화: linear `(v−min)/(max−min)`, log `ln(1+v−min)/ln(1+max−min)`, fixed `v/ref`(텍스트 길이와 무관). 우측 정규화 그래프는 선택한 필드의 세 방식을 단위 index 순으로 동시에 그립니다(픽셀 열마다 최소–최대 범위와 평균).

## 재현성

- 무작위 값은 사용하지 않습니다. 같은 텍스트와 같은 설정은 같은 좌표를 만듭니다.
- `save .json`은 모든 설정·카메라 자세·텍스트 해시(선택적으로 텍스트)를 저장합니다. 다시 불러오면 동일한 관측 화면이 재현됩니다.
- 변환 중에는 매 프레임 단위 수와 인덱스 보존을 검사해 타임라인에 표시합니다.

## 조작

- 좌측: 텍스트 입력, 표의 행 클릭 또는 텍스트 커서 이동 → 해당 단위와 같은 문자 전체를 3D에서 강조
- 중앙: 드래그 회전, 휠 확대, 우클릭 드래그 이동, 클릭으로 점 선택, `Space` 재생·정지, `Esc` 선택 해제
- 하단: 0–100% 슬라이더, 재생·정지·역방향·반복 방식·속도

## Phase 4 · Higher-dimensional Projection

상단에서 `4 · 4D projection` 모드로 전환합니다. 인코딩·렌더링·관측(카메라)은 Phase 1–3과 공유합니다.

```
raw4 = (S, C, R, D)              인코딩이 바뀔 때만 다시 계산
base4 = normalize(raw4)          정규화 설정이 바뀔 때만 다시 계산
rot4 = M(angles, order) · base4  매 프레임, 각도에서 행렬을 새로 구성(누적 오차 없음)
xyz, mask, hidden = project(rot4)
```

**정규화** (`src/hyper/normalize4.ts`): raw · min-max · logarithmic · standardization · fixed scale. 축별 통계(min·max·mean·std)를 따로 계산하며 `p = (norm(v) − center + offset) · scale · weight`입니다. 값이 모두 같은 축은 0으로 처리해 0으로 나누지 않습니다. `lock as reference`는 현재 텍스트의 통계를 저장해 다른 텍스트에도 같은 기준을 적용합니다(실험 JSON에 저장).

**회전** (`src/hyper/rotation.ts`): SC·SR·SD·CR·CD·RD 평면 회전 행렬, 각 −180°…180°. 기본 적용 순서는 SC → SR → SD → CR → CD → RD이며 `M = R(RD)·R(CD)·R(CR)·R(SD)·R(SR)·R(SC)`입니다. 순서는 패널에서 바꿀 수 있고, `show default order (A/B)`와 검사기의 `order Δ`(기본 순서 결과와의 평균·최대 4D 거리)로 비교합니다. 평면마다 자동 회전 여부와 속도(°/s)를 지정합니다.

**투영** (`src/hyper/project4.ts`)

| 방식 | 규칙 |
|---|---|
| 4D→3D orthographic | 제외 축 하나를 빼고 나머지 세 축을 x·y·z로 |
| 4D→3D perspective | `factor = d / (d − w)`. `d − w < near clip`인 점은 위치를 바꾸지 않고 표시에서 제외하며 개수를 표시 |
| 4D→2D | 선택한 두 축을 x·y로 직접 투영, 카메라는 평면에 고정 |
| 4D→3D→2D | 4D→3D 결과를 3D 카메라(원근·직교, 별도 설정)로 관측. 중첩은 화면 픽셀 기준으로 측정 |

4D 회전(우측 패널·하단 트랜스포트)과 3D 카메라(화면 드래그·휠·관측 버튼)는 서로 영향을 주지 않습니다.

**색상**: monochrome · sequence position · S · C · R · D · hidden dimension. hidden은 투영에서 빠진 회전 후 좌표값을 현재 프레임의 보이는 점 기준 최소–최대로 명암(gray) 또는 색(ramp)으로 표시합니다. 4D→2D에서 ramp는 첫 번째 제외 축을 색, 두 번째를 밝기로 씁니다.

**프리셋** (`src/hyper/presets.ts`, 조건만 바꾸고 나머지 설정은 유지)

| 프리셋 | 조건 |
|---|---|
| 01 Static | 각도 전부 0°, 자동 회전 없음, 기본 순서 |
| 02 Single Plane | 각도 0°, SD만 20°/s 자동 회전 |
| 03 Compound Rotation | 각도 0°, SR 13°/s · CD 21°/s · RD 8°/s |
| 04 Projection Study | 자동 회전 정지, 현재 각도 유지, 투영 방식 순환 |
| 05 Hidden Dimension | 색상 hidden(gray), 4D→3D orthographic, D 제외 |

**Information Loss Inspector** (화면 우상단): 문자 수, 서로 다른 문자 수, 4D 좌표 수, 서로 다른 4D 좌표 수, 투영 차원, 제외 축, 범위 밖 점 수, 중첩 점 수와 기준 허용오차, 회전 순서 차이. 중첩은 허용오차 크기의 셀로 양자화해 같은 셀에 2점 이상 있는 경우이며, 공간적 측정일 뿐 정보이론적 손실량이 아닙니다. 점을 클릭하면 원본 index·S·C·R·D, 정규화·회전 좌표, 같은 셀에 겹친 단위 목록이 하단에 표시됩니다.

**기타**: `freeze`(자동 회전을 멈추고 현재 형태 유지), `● rec`(관측 화면 WebM 녹화), `png`.

## Phase 5 · Shader & Material Transformation

상단의 `geometry / shader / surface / projection` 스튜디오 모드는 Phase 1–4의 출력(xyz + 범위 밖 마스크)을 공통 입력으로 받습니다. 4D 회전·투영, 3D 변형(t), 인코딩은 그대로 유지되며, Phase 5 계층(`src/studio/studioLayer.ts`)은 그 좌표를 읽기만 하고 수정하지 않습니다. 셰이더는 vertex / fragment / uniform / attribute / render target을 분리해 두었습니다(`src/shader/glsl.ts`, `materials.ts`, `fieldEngine.ts`, `src/surface/surfaceMaterial.ts`).

```
xyz, mask ──splat──▶ raw density (float RT, ONE/ONE 가산) ──max 축약──▶ 1×1 max
encoding S, prev ──data texture──▶ recurrence (픽셀 단위 계산) ──▶ raw
raw ──tone(정규화·log·노출·대비·임계)──▶ tone ──Gaussian blur──▶ smooth
tone ─▶ Density / Contour 표시      smooth ─▶ Relief 변위 · Perforation 마스크
```

### 모드별 수학 규칙

| 모드 | 규칙 |
|---|---|
| Density | 투영 평면(XY·XZ·ZY) 위에서 점마다 biweight 커널 K(d) = s·(1 − d²/h²)², d < h를 **가산**합니다(알파 합성 아님). h = 반경 × 해상도. 정규화: 텍스트별(필드 최대값) 또는 고정 기준값(텍스트 간 공유). linear v = raw/ref, log v = ln(1+raw)/ln(1+ref). 이후 v·2^exposure, ½ 중심 대비, [0,1] 절단, 임계값 미만은 0. |
| Recurrence | M(i,j) = [Sᵢ = Sⱼ]. previous: prev(i)=j 또는 prev(j)=i. interval: 동일하면서 d_min ≤ \|i−j\| ≤ d_max. N-gram: k < N 전체에서 S_{i+k} = S_{j+k}. 공백·문장부호를 포함합니다. 행렬은 저장하지 않고 픽셀마다 인코딩 텍스처에서 계산합니다. 한 픽셀이 c > 1 셀을 덮으면 k×k(k = min(16, ⌈c⌉)) 표본의 블록 평균을 쓰며, 방식과 해상도는 HUD에 표시됩니다(c ≤ 1이면 정확값). |
| Contour | 개수 모드는 Δ = (1−t)/(n+1), 간격 모드는 Δ = interval로 하고 등치선 레벨을 t + kΔ에 둡니다. f = (v−t)/Δ가 정수에서 선 두께/2 화면 픽셀 이내이면 선입니다(fwidth). 노이즈는 넣지 않습니다. continuous는 필드 회색과 선, discrete는 선만 표시합니다. |
| Relief | z(u,v) = height · size · progress · h(u,v)이며, h는 smooth 필드(반전 가능)입니다. 버텍스 셰이더에서 변위시키고, 법선은 중심 차분 n = normalize(−∂z/∂x, −∂z/∂y, 1)로 구합니다. 그림자 깊이 재질도 같은 변위를 씁니다. |
| Crease | **segment** 규칙: 텍스트를 K+1 구간으로 나누고, 패널 폭은 1 + 새 문자 수에 비례합니다. 접힘각 θ_k = angle·(r_{k+1} − r̄)/max\|r − r̄\|이며, r은 구간 내 반복 비율입니다. **recurrence** 규칙: R이 큰 K개 반복쌍의 (prev+i)/2 위치에 접힘선을 두고, θ = ±angle·R/R_max로 하되 부호는 S의 홀짝으로 정합니다. 강체 아코디언 접기이며 방향 각 α = Σθ_k·progress입니다. |
| Perforation | region: s ≥ mix(1, threshold, progress) 영역의 프래그먼트를 버립니다. hole grid: 셀 중심 값 v ≥ threshold이면 반지름 ½·cell·√v·progress의 구멍을 냅니다. 가장자리 대비는 절단선 2px 띠의 명도를 조정합니다. 두께 미리보기는 오프셋된 두 번째 층입니다. |
| Shadow | directional 또는 point 광원을 방위각·고도·거리(바운딩 반지름 배수)로 배치합니다. 수신면은 floor / back / side / all이며, 그림자 대비는 ShadowMaterial의 불투명도입니다. shadow only 모드에서는 입체를 색·깊이 쓰기 없이 그림자에만 참여시킵니다. 입체는 점 위치의 큐브(반지름의 %) 또는 Relief/Crease/Perforation 면입니다. 광원은 패널에서만 바뀌며 카메라와 무관합니다. |

### 비교 (A/B/C/D)
- A: 원문.
- B: mulberry32(seed) + Fisher–Yates 셔플. 문자 빈도가 정확히 같고 같은 seed에서 재현됩니다.
- C: 다른 텍스트.
- D: 인공 반복(periodic / Zimin / Fibonacci word / single). 길이 0은 A와 같은 길이를 뜻합니다.

분할 화면의 두 뷰는 형태 변수(배열·매핑·t·4D 정규화 설정·각도·순서·투영)와 색상을 항상 공유합니다. 카메라는 동기화하거나 독립(각 절반에서 드래그)으로 둘 수 있습니다. 정규화 기준을 공유하면 두 번째 뷰가 A의 4D 통계, A의 필드 영역, A의 필드 최대값(고정 기준)을 씁니다. `field difference`는 두 정규화 필드의 평균·최대 |Δ|를 보여 줍니다.

### 저장 · 재현
실험 JSON에 `studio` 전체(모드, 입력, 필드·행렬·등치선·표면·그림자 파라미터, 진행도)가 카메라·4D 설정과 함께 저장됩니다. 같은 텍스트와 같은 JSON에서 같은 이미지가 나옵니다(검증: 8개 모드 상태에서 저장 → 불러오기 후 픽셀 일치). `png`는 화면을, `field PNG`는 정규화 필드를 고유 해상도로 내보냅니다.

### 대체 경로 · 자원
- float 렌더 타깃이 없거나 커널 크기가 GPU 점 크기 한계를 넘으면 같은 식을 CPU에서 계산합니다(half-float 텍스처). 사용 경로와 이유는 HUD에 표시됩니다.
- float blending이 없으면 half-float로 누적합니다(상대 오차 약 10⁻³).
- 해상도, 그림자 맵, 표면 격자가 바뀌면 이전 GPU 자원을 해제합니다. 비교를 끄면 두 번째 필드 엔진도 해제합니다.

### 검증 결과 (swiftshader 소프트웨어 GL)
- GPU density와 CPU 기준의 최대 상대 오차: 3×10⁻⁶.
- GPU 반복 행렬과 CPU의 차이: 0.
- ABBA와 가나나가의 렌더 타깃 및 화면 이미지: 동일.
- ABAB/AABB(같은 길이, 다른 배열): 다름.
- 셔플 결과(10,573자): 빈도 동일, 순서 상이, 필드 평균 |Δ| 0.19.
- 10k자 모드 전환 후 인코딩 해시: 불변.
- 모드 전환을 27회 반복한 뒤 geometries/textures: 11/18에서 유지.
- 카메라를 이동한 뒤 원위치하면 화면이 픽셀 단위로 같고, 광원 위치는 변하지 않습니다. 광원 방위를 바꾸면 화면이 바뀝니다.
- CPU 대체 경로와 GPU 톤의 차이: 5×10⁻⁴ 이하.
- Phase 1–4 회귀 스크립트: 통과.

### 한계
- Perforation은 프래그먼트 마스크이며 실제 메시가 아닙니다. 절단면 벽, 두께가 있는 입체, 내보내기용 형상은 Phase 6의 범위입니다.
- Crease는 절차적 강체 접기입니다. 자기 충돌, 종이 늘어남, 평탄 접기 가능성(Kawasaki/Maekawa 조건)은 검사하지 않습니다.
- Relief의 정밀도는 필드 해상도와 표면 격자에 묶여 있습니다. 작은 커널과 높은 높이 배율은 계단 또는 뾰족한 형태를 만들 수 있습니다(smoothing으로 완화).
- 3D 변형 모드의 정규화 공유는 매핑 정규화가 fixed일 때만 완전합니다. linear/log는 텍스트별 범위를 씁니다.
- 반복 행렬의 블록 평균은 축당 16표본 상한이 있는 표본 평균입니다. 매우 큰 n에서 축소 화면은 근사이며, 창(i₀, j₀, span)을 좁히면 정확해집니다.
- 그림자 해상도는 그림자 맵 크기와 수신면 범위에 따라 정해집니다.

### 후속 개발 가능성
- smooth 필드에서 높이맵 메시를 추출하고 STL/OBJ로 내보내기. 버텍스 변위 식이 CPU에서도 그대로 재현 가능하도록 분리되어 있습니다.
- Perforation 임계 등치선에서 marching squares로 실제 윤곽을 뽑고, 두께를 주어 압출하기.
- Crease 접힘선 목록(위치·각도)을 재단 도면(SVG)으로 내보내고 평탄 접기 조건 검사하기.
- 하나의 입체와 여러 광원·수신면에서 얻은 그림자 이미지 세트를 일괄 내보내기.

## Phase 6 · Materialization & Computational Sculpture

상단의 `sculpture` 스튜디오 모드는 Phase 1–5와 같은 입력(현재 표시 중인 xyz + 범위 밖 마스크 + 인코딩 S/C/R/D/prev)을 받아 **실제 삼각형 메시**를 만듭니다. 계산은 Web Worker(`src/sculpture/worker.ts`)에서 이루어지며, 워커를 쓸 수 없으면 같은 함수를 메인 스레드에서 실행합니다. 화면에 그려지는 메시와 STL/GLB로 내보내는 메시는 같은 버퍼입니다(표시용 변환 없음).

```
xyz, mask, S/C/R/D ─▶ 3D 밀도장 ρ (biweight 가산, 격자) ─▶ voxel {ρ ≥ θ} / isosurface ρ = θ (marching tetrahedra)
text ─구두점·줄바꿈 분할─▶ segment k ─▶ 2D 단면 f_k (density / recurrence / contour / perforation / profile) ─▶ 압출 층
Phase 5 density field (CPU 동일 식) ─▶ 천공 판(marching squares + 압출) · 부조 메시(z = 같은 식)
crease 목록 (Phase 5 규칙) ─▶ 패널 분할 + 강체 접기 + 두께
mesh ─▶ 단면(mesh ∩ plane) · 분석(연결 성분, 경계·비다양체 간선, 부피) · 검증 · STL/GLB
```

### 모드별 규칙과 메시 생성 여부

| 모드 | 규칙 | 메시 |
|---|---|---|
| Volume field | 축 배율을 적용한 점마다 ρ += w·(1 − d²/h²)², d < h. h = 커널 반경 × 최장 변, 격자 간격 = 최장 변 / 해상도, 가장자리 여유 h + 2셀. w: uniform(1), S·C·R·D / 최대값, index / (n−1). 정규화: 텍스트별 최대값 또는 고정 기준값. 윤곽을 임의로 만들지 않으며, 모든 모드가 이 장을 공유합니다. | (장 자체는 메시 아님) |
| Voxel | voxel = [ρ ≥ θ] (반전 가능, 반전 시 격자 가장자리는 비움). surface only는 6-이웃이 모두 찬 내부 복셀을 비웁니다. 서로 맞닿은 면을 제거하고 꼭짓점을 공유하는 면 메시를 만들며, 표시 뷰(전체·외곽·내부·반 절단·층 분리)는 InstancedMesh를 씁니다. | 생성 (닫힘. 모서리로만 닿는 복셀은 비다양체 간선으로 보고) |
| Isosurface | ρ = θ 등위면. Freudenthal 6-사면체 분할의 marching tetrahedra로 간선 공유 꼭짓점을 만들어 열린 틈이 없습니다. Taubin 평활(λ 0.5, μ −0.53), 꼭짓점 군집 단순화, 법선(smooth / flat / 장의 기울기)을 고를 수 있습니다. θ가 바뀌면 메시를 새로 계산하므로 병합·분리는 수학적으로만 일어납니다. | 생성 (닫힘, 방향 일관) |
| Stratification | 문자 수, 문장(. ! ? … 。！？ 줄바꿈), 문단(빈 줄) 단위로 분할합니다(의미 분석 없음). 층 k의 단면 = {f_k > 임계}이며, f_k는 그 구간의 2D 밀도장 / 반복 행렬 / 등치선 띠 / 구멍 격자 / S 높이 배열입니다. 모든 층은 같은 영역과 전역 최대값으로 정규화합니다. marching squares 윤곽(바깥 CCW, 구멍 CW)을 압출하며, 회전·배율·간격·분해·순차 조립을 지원합니다. 보간을 켜면 인접 층 사이를 선형 보간한 격자에서 등위면을 추출해 연속면을 만듭니다. | 생성 (층마다 닫힌 입체) |
| Subtraction A | 두께 T의 판에서 {v ≥ t′}(region) 또는 셀 중심값 기반 원형 구멍(hole grid)을 뺍니다. t′ = mix(1, 임계, progress). 최소 벽 두께를 강제하면 거리 변환(EDT)으로 구멍을 벽/2만큼 줄입니다. depth = 1이면 관통 구멍(압출), depth < 1이면 막힌 구멍(3D 격자, 최대 96²)입니다. additive는 같은 영역을 재료로 씁니다. | 생성 (닫힘. 관통 구멍 수 = genus) |
| Subtraction B | 블록 ∖ {ρ ≥ t′} 또는 블록 ∩ {ρ ≥ t′}. 절삭 깊이 z ≥ z_cut만 제거하며, 격자 위 min/max 합성 후 등위면을 추출합니다. additive + subtractive 부피 = 블록 부피(오차 2% 이내 검증). | 생성 (닫힘) |
| Relief geometry | z = height · size · progress · h(u,v). h는 Phase 5와 같은 CPU 밀도장·톤·평활이며, 표본 규약도 GPU 선형 필터와 같습니다. 두께가 0보다 크면 바닥면과 옆면을 붙인 닫힌 판이 됩니다. | 생성 (두께 > 0이면 닫힘) |
| Crease geometry | Phase 5 접힘선을 병합한 뒤 정사각형을 패널로 자르고, 셰이더와 같은 foldPoint로 강체 접기를 합니다. 두께는 패널 법선 방향, 접힘선에서는 이등분 방향으로 t/cos(Δα/2)만큼 둡니다. 자기 교차와 종이 실현 가능성은 검사하지 않습니다. | 생성 (닫힘) |

### 관측
- exterior · interior(반 절단 클리핑) · section · exploded(연결 성분을 중심에서 ×0.8만큼 이동) · shadow(바닥·뒷면 수신면) · inspect(열린·비다양체 간선 표시).
- **시각적 클리핑**: 렌더러의 클리핑 평면으로 숨기기만 합니다. **기하학적 단면**: mesh ∩ plane 선분을 메시 간선 기준으로 연결해 루프를 만듭니다. 방향은 d = n × N이므로 재료가 왼쪽에 있고, 바깥 윤곽은 CCW, 빈 공간은 CW가 됩니다. 단면 면적은 부호 있는 면적의 합입니다.
- 단면 위치는 축 X/Y/Z, 회전, 슬라이스 두께, 개수(≤ 32), 간격을 받습니다. 위치는 법선 방향 바운딩 박스 반폭에 대한 비율(−1…1)입니다. 2D 패널은 각 단면을 even–odd로 채우고 면적, 닫힌 곡선 수, 빈 공간 수, 열린 곡선 수를 표시하며, 단면 PNG(2048²)로 저장할 수 있습니다.
- 재질: Matte White(기본), Black, Ceramic, Brushed Metal, Transparent Glass, Wireframe, Surface Normal. 광원 방위·고도·세기, 그림자, 배경(검정·회색·흰색). 무작위 텍스처는 쓰지 않습니다. Phase 4의 관측 카메라와 원근·정사영이 그대로 적용됩니다.

### Materialization Timeline
- `materialize`
  - voxel·isosurface: t < 0.3에서 점, 0.15–0.8에서 밀도장 점구름, t ≥ 0.6부터 임계값 mix(1, θ, (t − 0.6)/0.4)로 메시가 나타납니다.
  - strata: 텍스트 순서대로 층을 조립합니다.
  - subtraction: 닫힌 판·블록에서 재료를 제거합니다.
  - relief·crease: 0–0.6에서 평면이 변형되고, 이후 두께가 생깁니다.
- `threshold sweep`: 임계값·등위값 = mix(from, to, t).
- `section sweep`: 절단면이 −1에서 +1로 이동합니다.
- 재생·일시정지·역방향·반복(once / repeat / ping-pong)·속도를 지원합니다. 모든 t에서 그 t의 파라미터로 메시를 새로 만들며, 꼭짓점 보간은 쓰지 않습니다. 재생 중과 조작 중에는 미리보기 해상도로 계산하고, 멈춘 뒤 350 ms가 지나면 최종 해상도로 다시 계산합니다.

### Geometry Inspector · 내보내기 · 검증
- **인스펙터**
  - 꼭짓점·면, 바운딩 박스, 표면적.
  - 부피: 닫혀 있고 방향이 일관될 때만 표시합니다.
  - 연결 성분, genus, 점유율·빈 공간 비율(바운딩 박스 기준), 갇힌 공동, 경계·비다양체 간선, 방향 충돌, 퇴화 면, 비유한 값.
  - 최소 두께 미달 셀(EDT 기반 열림 연산), 재료 안에 놓인 원래 단위의 비율.
  - 추적 가능성: 다대일인지, 층·패널 수준에서 일대일인지 표시합니다.
  - 빌드 시간과 워커 사용 여부.
  - "밀도 → 표면은 일대일이 아니다"라는 주의 문구.
- **STL**: binary, 표시 메시 그대로. **GLB**: GLTFExporter binary.
- 검증 항목:
  - 좌표 유한성(NaN·Infinity), 퇴화 삼각형, 열린 경계, 비다양체 간선.
  - 면 방향, 법선(양의 부피), 분리된 부품, 최소 두께 검사 가능 여부.
  - 오류가 있으면 원인과 조치(해상도·두께·임계값 조정)를 표시합니다. 오류가 있는 상태에서 버튼을 두 번 누르면 그대로 내보낼 수 있습니다.
- **STL을 생성할 수 있다는 것과 출력 가능하다는 것은 다릅니다.** 재료, 공정, 크기, 오버행, 서포트는 평가하지 않습니다.

### 비교
- 분할 화면의 두 번째 뷰는 같은 텍스트를 다른 조형 방식으로 만들거나, 다른 텍스트(셔플 B, 다른 텍스트 C, 인공 반복 D)를 같은 방식으로 만듭니다.
- 정규화 기준을 공유하면 두 번째 뷰가 A의 격자 영역과 기준값을 그대로 씁니다(같은 공간 배율·같은 정규화). 임계값, 해상도, 카메라(동기화 시), 광원, 재질은 공유됩니다.

### 저장 · 재현
- 실험 JSON에 `sculpture` 전체(모드, 관측, 장·복셀·등위면·층·차감·표면·단면·타임라인·렌더·비교 파라미터)가 저장됩니다.
- 이전 JSON은 기본값으로 병합됩니다. 같은 텍스트와 JSON에서 같은 메시가 나옵니다(검증: 10,500자 등위면 좌표 해시가 저장 → 불러오기 전후로 일치).

### 검증 결과 (swiftshader 소프트웨어 GL, Vitest + Playwright)
- **단위 테스트 91개 통과** (Phase 1–6). 다음 항목을 확인했습니다.
  - 구: 닫힘, genus 0, 부피 오차 2% 이내. 토러스: genus 1. 떨어진 두 덩어리: 2성분.
  - 복셀 공동 검출, 고리 압출의 부피 = 면적 × 높이, 단면의 바깥·구멍 구분과 면적.
  - EDT, 문장·문단 분할.
  - 6개 모드 모두 닫힌·방향 일관·유한·결정적 메시 생성. 셔플 텍스트 ≠ 원문. 등위값이 높을수록 부피 감소.
  - 가산 + 감산 = 블록. 부조 메시가 셰이더 식과 일치. 접기 결과가 foldPoint와 일치.
  - 관통 구멍 판의 genus = 구멍 수, STL 크기 일치.
- **10,500자에서 빌드 시간**(워커 기준, 최종 해상도)

  | 모드 | 빌드 시간 | 면 수 |
  |---|---|---|
  | 등위면 | 0.2 s | 6.8만 |
  | 복셀 | 0.05 s | 2.0만 |
  | 층 | 0.27 s | 12만 |
  | 천공 판 | 0.32 s | 3.0만 |
  | 부조 | 0.22 s | 10만 |
  | 블록 차감 | 0.32 s | 20만 |

  모든 결과가 닫혀 있습니다(복셀 제외).
- **미리보기 → 최종 해상도**: 72 → 40 → 72. 등위값을 0.05에서 0.8로 올리면 면 수가 단조 감소하고, 연결 성분은 1 → 2 → 1 → 10으로 바뀝니다(병합·분리 관측). threshold sweep 재생 중에는 성분 수가 19 → 3 → 4 → 14 → 11 → 5 → 2로 변합니다.
- **자원·안정성**: 반복 빌드 후 geometries/textures 4/3, 25초 연속 재생 중에도 4/3과 JS 힙 17 MB가 유지됩니다.
- **내보내기와 회귀**
  - STL: 삼각형 수 헤더 = 파일 크기와 일치. GLB: glTF 2 헤더 길이 일치.
  - 비교 뷰: A·B의 기준값과 격자 영역이 동일.
  - Phase 1–5 회귀 스크립트와 모바일(가로 넘침 0)을 통과했습니다.

### 한계
- 밀도장 → 메시는 다대일입니다. 같은 장을 만드는 텍스트는 여러 개이고, 등위면은 장의 나머지 값을 버리므로 표면에서 원래 문자를 개별적으로 복원할 수 없습니다. 층과 접기에서만 층·패널 단위의 대응이 남습니다.
- 격자 해상도가 형태의 최소 크기를 정합니다. 커널 반경이 격자 간격보다 작으면 점 단위로 끊어집니다. marching tetrahedra는 marching cubes보다 삼각형이 많습니다.
- 복셀 메시는 모서리·꼭짓점으로만 닿는 복셀에서 비다양체 간선을 만들 수 있으며, 인스펙터와 검증에 그대로 보고됩니다.
- 막힌 구멍 판은 3D 격자로 만들기 때문에 판 해상도를 96²으로 제한합니다. 관통 구멍 판은 판 해상도를 그대로 씁니다.
- 최소 두께 검사는 격자 위 형태학적 열림에 기반한 근사이며, 메시의 정확한 벽 두께 측정이 아닙니다. 부조·접기 모드는 검사하지 않습니다.
- Crease geometry는 절차적 강체 접기입니다. 자기 교차, 종이 늘어남, 평탄 접기 조건은 검사하지 않습니다.
- 꼭짓점 군집 단순화는 위상을 보존하지 않을 수 있습니다(구멍이 닫히거나 생길 수 있음). 결과의 닫힘 여부는 인스펙터에서 확인해야 합니다.
- 소프트웨어 GL 환경에서 검증했습니다. 실제 GPU의 그림자 품질과 프레임 속도는 측정하지 않았습니다.

### 미구현 (Phase 7 범위 또는 후속 과제)
- 포스터·벡터(SVG/PDF) 출력, 영상 인코딩, 아카이브: Phase 7.
- 정확한 메시 불리언(CSG). 현재 차감은 격자 위의 min/max 합성 후 등위면을 추출하는 근사입니다.
- 출력 가능성 평가(오버행, 서포트, 재료별 최소 두께), 자기 교차 검사.
- Marching Cubes 대체 구현과 이차 오차 기반 단순화(QEM).
