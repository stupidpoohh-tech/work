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
