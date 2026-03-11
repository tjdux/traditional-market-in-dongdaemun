import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { toPng } from "html-to-image";
import marketsGeoJson from "./data/markets.geojson?raw";

// SVG 뷰박스 설정
const SVG_WIDTH = 800;
const SVG_HEIGHT = 700;
const PADDING = 20;

// 표시할 동 목록
const VISIBLE_DONGS = [
  "신설동", "용두동", "제기동", "청량리동",
  "회기동", "휘경1동", "휘경2동", "이문1동", "이문2동",
];

// 위경도 → SVG 좌표 변환 (bounds를 인자로 받음)
const lngLatToSvg = (lng, lat, bounds) => {
  const x =
    PADDING +
    ((lng - bounds.minLng) / (bounds.maxLng - bounds.minLng)) *
      (SVG_WIDTH - 2 * PADDING);
  const y =
    PADDING +
    ((bounds.maxLat - lat) / (bounds.maxLat - bounds.minLat)) *
      (SVG_HEIGHT - 2 * PADDING);
  return { x, y };
};

// GeoJSON 좌표를 SVG path 문자열로 변환
const coordsToPath = (coordinates, geometryType, bounds) => {
  const rings =
    geometryType === "MultiPolygon" ? coordinates[0][0] : coordinates[0];
  if (!rings || rings.length === 0) return "";

  const points = rings.map((coord) => {
    const { x, y } = lngLatToSvg(coord[0], coord[1], bounds);
    return `${x},${y}`;
  });

  return `M ${points.join(" L ")} Z`;
};

// 폴리곤 centroid 계산
const getPolygonCentroid = (coordinates, geometryType, bounds) => {
  const rings =
    geometryType === "MultiPolygon" ? coordinates[0][0] : coordinates[0];
  if (!rings || rings.length === 0) return { x: 0, y: 0 };

  const points = rings.map((coord) => lngLatToSvg(coord[0], coord[1], bounds));

  let signedArea = 0;
  let cx = 0;
  let cy = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const x0 = points[i].x;
    const y0 = points[i].y;
    const x1 = points[i + 1].x;
    const y1 = points[i + 1].y;

    const a = x0 * y1 - x1 * y0;
    signedArea += a;
    cx += (x0 + x1) * a;
    cy += (y0 + y1) * a;
  }

  signedArea *= 0.5;
  cx = cx / (6 * signedArea);
  cy = cy / (6 * signedArea);

  return { x: cx, y: cy };
};

// 특정 동에 대한 라벨 위치 수동 조정
const labelOffsets = {
  신설동: { x: 0, y: 0 },
  용두동: { x: 15, y: 0 },
  휘경2동: { x: 10, y: 5 },
};

const getLabelPosition = (coordinates, geometryType, dongName, bounds) => {
  const center = getPolygonCentroid(coordinates, geometryType, bounds);
  const offset = labelOffsets[dongName] || { x: 0, y: 0 };
  return {
    x: center.x + offset.x,
    y: center.y + offset.y,
  };
};

// 행정동 이름 추출
const extractDongName = (fullName) => {
  const parts = fullName.split(" ");
  return parts[parts.length - 1];
};

// 필터링된 피처에서 bounds 계산
const computeBounds = (features) => {
  let minLng = Infinity, maxLng = -Infinity;
  let minLat = Infinity, maxLat = -Infinity;

  features.forEach((feature) => {
    const type = feature.geometry.type;
    const rings =
      type === "MultiPolygon"
        ? feature.geometry.coordinates[0][0]
        : feature.geometry.coordinates[0];

    rings.forEach(([lng, lat]) => {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    });
  });

  // 약간의 여백
  const lngPad = (maxLng - minLng) * 0.03;
  const latPad = (maxLat - minLat) * 0.03;

  return {
    minLng: minLng - lngPad,
    maxLng: maxLng + lngPad,
    minLat: minLat - latPad,
    maxLat: maxLat + latPad,
  };
};

// 시장 데이터 파싱
const marketsData = JSON.parse(marketsGeoJson);

// 제기동 밀집 구역 확대 인셋 설정
const ZOOM_CLUSTER = {
  // 밀집 구역의 위경도 범위 (제기동 시장 밀집 지역)
  minLng: 127.036,
  maxLng: 127.0445,
  minLat: 37.5775,
  maxLat: 37.584,
};
// 확대 인셋 박스 위치·크기 (SVG 좌표)
const INSET_X = 450;
const INSET_Y = 430;
const INSET_SIZE = 240;

// 시장 유형별 색상
const marketTypeColors = {
  등록시장: "#f59e0b",
  인정시장: "#ef4444",
  무등록시장: "#a855f7",
  골목형상점가: "#22d3ee",
};

function App() {
  const [geoData, setGeoData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [hoveredMarket, setHoveredMarket] = useState(null);
  const mapRef = useRef(null);

  // GeoJSON 데이터 로드
  useEffect(() => {
    fetch("/dongdaemun.geojson")
      .then((res) => res.json())
      .then((data) => {
        setGeoData(data);
        setLoading(false);
      })
      .catch((err) => {
        console.error("GeoJSON 로드 실패:", err);
        setLoading(false);
      });
  }, []);

  // 필터링된 피처와 bounds를 메모이제이션
  const { filteredFeatures, bounds } = useMemo(() => {
    if (!geoData) return { filteredFeatures: [], bounds: null };

    const filtered = geoData.features.filter((feature) => {
      const dongName = extractDongName(feature.properties.adm_nm);
      return VISIBLE_DONGS.includes(dongName);
    });

    return {
      filteredFeatures: filtered,
      bounds: computeBounds(filtered),
    };
  }, [geoData]);

  const handleExportPng = useCallback(() => {
    if (mapRef.current === null) return;

    toPng(mapRef.current, {
      cacheBust: true,
      backgroundColor: "#2a2a2a",
      pixelRatio: 2,
    })
      .then((dataUrl) => {
        const link = document.createElement("a");
        link.download = "dongdaemun-map.png";
        link.href = dataUrl;
        link.click();
      })
      .catch((err) => {
        console.error("PNG 저장 실패:", err);
      });
  }, [mapRef]);

  if (loading || !bounds) {
    return (
      <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center">
        <div className="text-xl">지도 데이터 로딩 중...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white p-4">
      <div className="max-w-5xl mx-auto">
        <h1 className="text-2xl font-bold text-center mb-4">
          동대문구 전통시장 지도
        </h1>

        <div ref={mapRef} className="bg-gray-800 rounded-lg p-2 mb-4">
          <svg
            viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
            className="w-full h-auto"
          >
            {/* 배경 */}
            <rect
              x="0"
              y="0"
              width={SVG_WIDTH}
              height={SVG_HEIGHT}
              fill="#3a3a3a"
            />

            {/* 제목 */}
            <rect
              x={46}
              y={49}
              width={368}
              height={72}
              rx={8}
              fill="none"
              stroke="#888"
              strokeWidth="2"
            />
            <rect
              x={52}
              y={55}
              width={356}
              height={60}
              rx={5}
              fill="none"
              stroke="#888"
              strokeWidth="2"
            />
            <text
              x={230}
              y={53 + 35}
              fill="#fff"
              fontSize="44"
              fontWeight="700"
              textAnchor="middle"
              dominantBaseline="middle"
            >
              동대문구 전통시장
            </text>

            {/* 행정동 폴리곤 */}
            {filteredFeatures.map((feature, idx) => {
              const geometryType = feature.geometry.type;
              const path = coordsToPath(
                feature.geometry.coordinates,
                geometryType,
                bounds,
              );
              const dongName = extractDongName(feature.properties.adm_nm);
              const labelPos = getLabelPosition(
                feature.geometry.coordinates,
                geometryType,
                dongName,
                bounds,
              );

              return (
                <g key={idx}>
                  <path
                    d={path}
                    fill="#5a5a5a"
                    stroke="#888"
                    strokeWidth="1.5"
                  />
                  <text
                    x={labelPos.x}
                    y={labelPos.y}
                    fill="#bbb"
                    fontSize="13"
                    fontWeight="500"
                    textAnchor="middle"
                    dominantBaseline="middle"
                  >
                    {dongName}
                  </text>
                </g>
              );
            })}

            {/* 제기동 밀집 구역 표시 사각형 */}
            {(() => {
              const srcTopLeft = lngLatToSvg(ZOOM_CLUSTER.minLng, ZOOM_CLUSTER.maxLat, bounds);
              const srcBottomRight = lngLatToSvg(ZOOM_CLUSTER.maxLng, ZOOM_CLUSTER.minLat, bounds);
              const srcW = srcBottomRight.x - srcTopLeft.x;
              const srcH = srcBottomRight.y - srcTopLeft.y;
              return (
                <rect
                  x={srcTopLeft.x}
                  y={srcTopLeft.y}
                  width={srcW}
                  height={srcH}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                  opacity={0.8}
                />
              );
            })()}

            {/* 전통시장 마커 */}
            {marketsData.features.map((market, idx) => {
              const [lng, lat] = market.geometry.coordinates;
              const { x, y } = lngLatToSvg(lng, lat, bounds);
              const props = market.properties;
              const color = marketTypeColors[props.type] || "#22d3ee";
              const isHovered = hoveredMarket === idx;
              const radius = isHovered ? 7 : 5;
              const inCluster =
                lng >= ZOOM_CLUSTER.minLng &&
                lng <= ZOOM_CLUSTER.maxLng &&
                lat >= ZOOM_CLUSTER.minLat &&
                lat <= ZOOM_CLUSTER.maxLat;

              return (
                <g
                  key={`market-${idx}`}
                  onMouseEnter={() => setHoveredMarket(idx)}
                  onMouseLeave={() => setHoveredMarket(null)}
                  style={{ cursor: "pointer" }}
                >
                  <circle
                    cx={x}
                    cy={y}
                    r={radius + 3}
                    fill={color}
                    opacity={0.25}
                  />
                  <circle
                    cx={x}
                    cy={y}
                    r={radius}
                    fill={color}
                    stroke="#fff"
                    strokeWidth="1.2"
                  />
                  {!inCluster && (
                    <text
                      x={props.name === "회기시장" ? x + 12 : props.name === "이경시장" ? x - 10 : props.name === "이경재래시장" ? x + 9 : x}
                      y={props.name === "이경시장" ? y + 12 : props.name === "회기시장" ? y - 3 : props.name === "회기역 골목형상점가" ? y + 18 : props.name === "신설동 들락거리 골목형상점가" ? y - 24 : props.name === "이경재래시장" ? y - 8 : y - 14}
                      fill="#fff"
                      fontSize="14"
                      fontWeight="600"
                      textAnchor={props.name === "회기시장" || props.name === "이경재래시장" ? "start" : props.name === "이경시장" ? "end" : "middle"}
                      dominantBaseline="middle"
                      style={{
                        paintOrder: "stroke",
                        stroke: "#000",
                        strokeWidth: "3px",
                        strokeLinecap: "round",
                        strokeLinejoin: "round",
                      }}
                    >
                      {props.name === "신설동 들락거리 골목형상점가" ? (
                        <>
                          <tspan x={x} dy="-7">신설동</tspan>
                          <tspan x={x} dy="14">들락거리 골목형상점가</tspan>
                        </>
                      ) : props.name === "청량 종합도매시장" ? (
                        <>
                          <tspan x={x} dy="-7">청량</tspan>
                          <tspan x={x} dy="14">종합도매시장</tspan>
                        </>
                      ) : (
                        props.name
                      )}
                    </text>
                  )}
                  {isHovered && (
                    <g>
                      <rect
                        x={x + 10}
                        y={y - 36}
                        width={130}
                        height={46}
                        rx={5}
                        fill="rgba(0,0,0,0.9)"
                        stroke={color}
                        strokeWidth="0.8"
                      />
                      <text x={x + 18} y={y - 23} fill="#fff" fontSize="8" fontWeight="600">
                        {props.name}
                      </text>
                      <text x={x + 18} y={y - 13} fill="#aaa" fontSize="6">
                        {props.type} · {props.shape}
                      </text>
                      <text x={x + 18} y={y - 3} fill="#aaa" fontSize="6">
                        {props.area_sqm
                          ? `연면적 ${props.area_sqm.toLocaleString()}㎡`
                          : "연면적 정보 없음"}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
            {/* 제기동 밀집 구역 확대 인셋 */}
            {(() => {
              const srcTopLeft = lngLatToSvg(ZOOM_CLUSTER.minLng, ZOOM_CLUSTER.maxLat, bounds);
              const srcBottomRight = lngLatToSvg(ZOOM_CLUSTER.maxLng, ZOOM_CLUSTER.minLat, bounds);

              // 연결선 (원본 사각형 → 인셋 박스)
              const lines = [
                { x1: srcBottomRight.x, y1: srcBottomRight.y, x2: INSET_X, y2: INSET_Y },
                { x1: srcBottomRight.x, y1: srcBottomRight.y, x2: INSET_X, y2: INSET_Y + INSET_SIZE },
              ];

              // 클러스터 내 시장 필터링
              const clusterMarkets = marketsData.features.filter((m) => {
                const [lng, lat] = m.geometry.coordinates;
                return (
                  lng >= ZOOM_CLUSTER.minLng &&
                  lng <= ZOOM_CLUSTER.maxLng &&
                  lat >= ZOOM_CLUSTER.minLat &&
                  lat <= ZOOM_CLUSTER.maxLat
                );
              });

              // 클러스터 좌표를 인셋 내부 좌표로 변환
              const clusterToInset = (lng, lat) => {
                const ix =
                  INSET_X +
                  ((lng - ZOOM_CLUSTER.minLng) / (ZOOM_CLUSTER.maxLng - ZOOM_CLUSTER.minLng)) *
                    INSET_SIZE;
                const iy =
                  INSET_Y +
                  ((ZOOM_CLUSTER.maxLat - lat) / (ZOOM_CLUSTER.maxLat - ZOOM_CLUSTER.minLat)) *
                    INSET_SIZE;
                return { x: ix, y: iy };
              };

              return (
                <g>
                  {/* 연결선 */}
                  {lines.map((l, i) => (
                    <line
                      key={`inset-line-${i}`}
                      x1={l.x1}
                      y1={l.y1}
                      x2={l.x2}
                      y2={l.y2}
                      stroke="#fbbf24"
                      strokeWidth="0.8"
                      strokeDasharray="4 3"
                      opacity={0.5}
                    />
                  ))}

                  {/* 인셋 배경 */}
                  <rect
                    x={INSET_X}
                    y={INSET_Y}
                    width={INSET_SIZE}
                    height={INSET_SIZE}
                    fill="#4a4a4a"
                    stroke="#fbbf24"
                    strokeWidth="1.5"
                    rx={4}
                  />

                  {/* 인셋 타이틀 */}
                  <text
                    x={INSET_X + INSET_SIZE / 2}
                    y={INSET_Y + INSET_SIZE + 15}
                    fill="#fbbf24"
                    fontSize="10"
                    fontWeight="600"
                    textAnchor="middle"
                  >
                    제기동 밀집 구역 확대
                  </text>

                  {/* 인셋 내부 동 경계 */}
                  <defs>
                    <clipPath id="inset-clip">
                      <rect x={INSET_X} y={INSET_Y} width={INSET_SIZE} height={INSET_SIZE} rx={4} />
                    </clipPath>
                  </defs>
                  <g clipPath="url(#inset-clip)">
                    {filteredFeatures.map((feature, idx) => {
                      const geometryType = feature.geometry.type;
                      const rings =
                        geometryType === "MultiPolygon"
                          ? feature.geometry.coordinates[0][0]
                          : feature.geometry.coordinates[0];
                      if (!rings || rings.length === 0) return null;

                      const points = rings.map((coord) => {
                        const { x, y } = clusterToInset(coord[0], coord[1]);
                        return `${x},${y}`;
                      });
                      const path = `M ${points.join(" L ")} Z`;

                      return (
                        <path
                          key={`inset-dong-${idx}`}
                          d={path}
                          fill="none"
                          stroke="#888"
                          strokeWidth="1"
                        />
                      );
                    })}
                  </g>

                  {/* 인셋 내부 시장 마커 */}
                  {clusterMarkets.map((market, idx) => {
                    const [lng, lat] = market.geometry.coordinates;
                    const { x, y } = clusterToInset(lng, lat);
                    const props = market.properties;
                    const color = marketTypeColors[props.type] || "#22d3ee";

                    return (
                      <g key={`inset-market-${idx}`}>
                        <circle
                          cx={x}
                          cy={y}
                          r={9}
                          fill={color}
                          opacity={0.25}
                        />
                        <circle
                          cx={x}
                          cy={y}
                          r={6}
                          fill={color}
                          stroke="#fff"
                          strokeWidth="1.2"
                        />
                        <text
                          x={props.name === "경동광성상가" ? x - 12 : props.name === "동서시장" ? x - 7 : props.name === "서울약령시장" ? x - 11 : props.name === "경동시장" ? x - 6 : ["청량리 전통시장", "청량리 농수산물시장", "청량리 청과물시장", "청량 종합도매시장", "청량리 수산시장"].includes(props.name) ? x + 11 : x}
                          y={props.name === "경동광성상가" ? y : props.name === "동서시장" ? y + 13 : ["청량리 전통시장", "청량리 농수산물시장", "청량리 청과물시장", "청량 종합도매시장", "청량리 수산시장"].includes(props.name) ? y : props.name === "경동시장" ? y + 12 : props.name === "서울약령시장" ? y : props.name === "청량리 종합시장" ? y - 21 : y - 11}
                          fill="#fff"
                          fontSize="14"
                          fontWeight="600"
                          textAnchor={["경동광성상가", "동서시장", "서울약령시장", "경동시장"].includes(props.name) ? "end" : ["청량리 전통시장", "청량리 농수산물시장", "청량리 청과물시장", "청량 종합도매시장", "청량리 수산시장"].includes(props.name) ? "start" : "middle"}
                          dominantBaseline="middle"
                          style={{
                            paintOrder: "stroke",
                            stroke: "#000",
                            strokeWidth: "2.5px",
                            strokeLinecap: "round",
                            strokeLinejoin: "round",
                          }}
                        >
                          {props.name === "청량리 종합시장" ? (
                            <>
                              <tspan x={x} dy="-7">청량리</tspan>
                              <tspan x={x} dy="14">종합시장</tspan>
                            </>
                          ) : (
                            props.name
                          )}
                        </text>
                      </g>
                    );
                  })}
                </g>
              );
            })()}
          </svg>

          {/* 범례 */}
          <div className="flex flex-wrap gap-4 px-2 pt-2 pb-1">
            {Object.entries(marketTypeColors).map(([type, color]) => (
              <div key={type} className="flex items-center gap-2">
                <span
                  className="w-3 h-3 rounded-full inline-block"
                  style={{ backgroundColor: color }}
                />
                <span className="text-sm text-gray-300">{type}</span>
              </div>
            ))}
            <span className="text-xs text-gray-500 ml-auto">
              총 {marketsData.features.length}개 시장
            </span>
          </div>
        </div>

        {/* PNG 저장 버튼 */}
        <div className="flex justify-end">
          <button
            onClick={handleExportPng}
            className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg font-medium transition-colors flex items-center gap-2"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
              />
            </svg>
            PNG 저장
          </button>
        </div>
      </div>
    </div>
  );
}

export default App;
