// components/sections/InteractiveMap.jsx

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useData } from '../../context/DataContext';
import apiService from '../../services/apiService';
import AfricaMap from '../svg/AfricaMap';
import './InteractiveMap.css';

const InteractiveMap = () => {
  const { countries: contextCountries } = useData();
  const [selectedCountry, setSelectedCountry] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [tooltip, setTooltip] = useState({ visible: false, x: 0, y: 0, text: '' });
  const [countryData, setCountryData] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedCountryData, setSelectedCountryData] = useState(null);
  const [hoveredCountry, setHoveredCountry] = useState(null);
  const [countryStats, setCountryStats] = useState(null);
  const [priorityCropsByCountry, setPriorityCropsByCountry] = useState({});
  const [cropsLoading, setCropsLoading] = useState(true);
  const mapRef = useRef(null);
  const tooltipTimeoutRef = useRef(null);

  // ===== FETCH COUNTRY STATS FROM BACKEND =====
  const fetchCountryStats = useCallback(async () => {
    try {
      const stats = await apiService.getCountryStats();
      setCountryStats(stats);
      return stats;
    } catch (err) {
      console.warn('Could not fetch country stats:', err);
      return null;
    }
  }, []);

  // ===== FETCH ALL COUNTRY DATA =====
  const fetchCountryData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const [countriesRes, stats] = await Promise.all([
        apiService.getCountries({ limit: 200 }),
        fetchCountryStats()
      ]);

      const countries = countriesRes.results || countriesRes || [];
      const dataMap = {};

      countries.forEach(country => {
        const slug = country.name?.toLowerCase().replace(/\s+/g, '-') || '';

        const biosafetyStatusMap = {
          'functional': 'Published',
          'draft': 'At Drafting/Validation',
          'development': 'At Drafting/Validation',
          'none': 'Not Available',
          'under_review': 'Under Review',
          'implemented': 'Implemented'
        };

        const readinessScore = country.readiness_score || 0;
        let activity = 'low';
        if (readinessScore >= 0.7) activity = 'high';
        else if (readinessScore >= 0.4) activity = 'medium';

        dataMap[slug] = {
          id: country.id,
          name: country.name,
          code: country.code,
          flag_emoji: country.flag_emoji || '🌍',
          region: country.region_name || 'Africa',
          activity: activity,
          readinessScore: readinessScore,
          biosafetyStatus: country.biosafety_status || 'development',
          biosafetyStatusDisplay: biosafetyStatusMap[country.biosafety_status] || 'Not specified',
          classificationApproach: country.classification_approach || 'Not specified',

          projects: country.active_projects || 0,
          institutions: country.institutions_count || 0,
          priorityCropsCount: country.priority_crops_count || 0,

          notes: country.notes || '',
          gedGuidelines: country.ged_guidelines || '',
          internationalAlignment: country.international_alignment || '',
          publicationsCount: country.publications_count || 0,
          confinedFieldTrials: country.confined_field_trials || 0,

          rawData: country
        };
      });

      setCountryData(dataMap);

      if (window.location.hash) {
        const hashCountry = window.location.hash.substring(1);
        if (dataMap[hashCountry]) {
          setSelectedCountry(hashCountry);
          setSelectedCountryData(dataMap[hashCountry]);
        }
      }

    } catch (err) {
      console.error('Error fetching country data:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [fetchCountryStats]);

  // ===== FETCH ALL PRIORITY CROPS ONCE, GROUP BY COUNTRY (keyed by id) =====
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setCropsLoading(true);
        const crops = await apiService.getAllPriorityCrops();
        if (cancelled) return;

        const grouped = {};
        let collapsed = 0;

        (crops || []).forEach(crop => {
          const cid = crop.country;
          if (!cid) return;

          if (!grouped[cid]) grouped[cid] = {};
          const bucket = grouped[cid];

          // Key by API row id -> preserves every distinct priority item
          // (crops, livestock, fisheries, agroforestry) and only collapses
          // literal duplicate rows.
          const key = `id:${crop.id}`;

          if (!bucket[key]) {
            bucket[key] = {
              id: crop.id,
              organism_name: crop.organism_name,
              organism_scientific: crop.organism_scientific,
              trait_improvement: crop.trait_improvement || '',
              socio_economic_importance: crop.socio_economic_importance || '',
              ged_potential: crop.ged_potential || '',
              ged_potential_display: crop.ged_potential_display || crop.ged_potential || '',
              ged_potential_badge_class: crop.ged_potential_badge_class || '',
              _display_order: crop.display_order ?? 999,
            };
          } else {
            collapsed++;
          }
        });

        if (collapsed > 0) {
          console.log(`[PriorityCrops] Collapsed ${collapsed} duplicate rows (same id).`);
        }

        const finalGrouped = {};
        Object.keys(grouped).forEach(cid => {
          finalGrouped[cid] = Object.values(grouped[cid]).sort(
            (a, b) =>
              a._display_order - b._display_order ||
              (a.organism_name || '').localeCompare(b.organism_name || '')
          );
        });

        setPriorityCropsByCountry(finalGrouped);
      } catch (err) {
        console.warn('Could not fetch priority crops:', err);
      } finally {
        if (!cancelled) setCropsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Load data on mount
  useEffect(() => {
    fetchCountryData();
  }, [fetchCountryData]);

  const getReadinessLevel = (score) => {
    if (score >= 0.7) return { label: 'Advanced', class: 'advanced' };
    if (score >= 0.4) return { label: 'Intermediate', class: 'intermediate' };
    return { label: 'Foundational', class: 'foundational' };
  };

  const getBiosafetyStatusLabel = (status) => {
    const labels = {
      'functional': 'Published',
      'draft': 'At Drafting/Validation',
      'development': 'At Drafting/Validation',
      'none': 'Not Available',
      'under_review': 'Under Review',
      'implemented': 'Implemented'
    };
    return labels[status] || status;
  };

  const getGedPotentialBadgeClass = (potential) => {
    const map = { 'High': 'bg-success', 'Medium': 'bg-warning', 'Low': 'bg-danger' };
    return map[potential] || 'bg-secondary';
  };

  const handleCountryClick = (countryId) => {
    if (isLoading) return;

    setIsLoading(true);
    setSelectedCountry(countryId);

    window.location.hash = countryId;

    const country = countryData[countryId];
    if (country) {
      setSelectedCountryData(country);
    }

    setTimeout(() => {
      setIsLoading(false);
    }, 300);
  };

  const handleCountryHover = useCallback((event, countryId, countryName) => {
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current);
    }

    setHoveredCountry(countryId);

    const rect = event.currentTarget.getBoundingClientRect();
    setTooltip({
      visible: true,
      x: rect.left + rect.width / 2,
      y: rect.top - 12,
      text: countryName
    });
  }, []);

  const handleCountryLeave = useCallback(() => {
    setHoveredCountry(null);
    tooltipTimeoutRef.current = setTimeout(() => {
      setTooltip({ visible: false, x: 0, y: 0, text: '' });
    }, 150);
  }, []);

  // ===== MEMOIZED STATS =====
  const stats = useMemo(() => {
    const countries = Object.values(countryData);
    const total = countries.length;
    const advanced = countries.filter(c => c.readinessScore >= 0.7).length;
    const intermediate = countries.filter(c => c.readinessScore >= 0.4 && c.readinessScore < 0.7).length;
    const foundational = countries.filter(c => c.readinessScore < 0.4).length;
    const avgScore = total > 0 ? countries.reduce((sum, c) => sum + c.readinessScore, 0) / total : 0;

    const totalProjects = countryStats?.total_projects ?? countries.reduce((sum, c) => sum + (c.projects || 0), 0);
    const totalInstitutions = countryStats?.total_institutions ?? countries.reduce((sum, c) => sum + (c.institutions || 0), 0);
    const totalPriorityCrops = Object.values(priorityCropsByCountry).reduce((s, a) => s + a.length, 0);

    return {
      total,
      advanced,
      intermediate,
      foundational,
      avgScore,
      totalProjects,
      totalPriorityCrops,
      totalInstitutions
    };
  }, [countryData, countryStats, priorityCropsByCountry]);

  // Check URL hash on mount
  useEffect(() => {
    if (window.location.hash && !loading && Object.keys(countryData).length > 0) {
      const hashCountry = window.location.hash.substring(1);
      if (countryData[hashCountry]) {
        setSelectedCountry(hashCountry);
        setSelectedCountryData(countryData[hashCountry]);
      }
    }
  }, [loading, countryData]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setTooltip({ visible: false, x: 0, y: 0, text: '' });
        setSelectedCountry(null);
        setSelectedCountryData(null);
        window.location.hash = '';
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Cleanup timeout
  useEffect(() => {
    return () => {
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current);
      }
    };
  }, []);

  if (loading) {
    return (
      <div className="interactive-map">
        <div className="map-loading">
          <div className="loading-spinner"></div>
          <p>Loading map data...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="interactive-map">
        <div className="map-error">
          <span className="error-icon">⚠️</span>
          <h3>Failed to load map</h3>
          <p>{error}</p>
          <button onClick={fetchCountryData} className="retry-button">
            ⟳ Retry
          </button>
        </div>
      </div>
    );
  }

  // Merge priority crops into the selected country's display data
  const baseDisplayData = selectedCountryData || (selectedCountry ? countryData[selectedCountry] : null);
  const displayData = baseDisplayData
    ? {
        ...baseDisplayData,
        priorityCrops: priorityCropsByCountry[baseDisplayData.id] || [],
      }
    : null;

  return (
    <div className="interactive-map">
      {/* Header */}
      <header className="map-header">
        <div className="header-content">
          <div className="header-left">
            <h1 className="map-title">
              <span className="title-icon">🌍</span>
               Genome Editing Applications in Africa
            </h1>
            <p className="map-subtitle">
              An interactive map showing genome editing ecosystem in {stats.total} African countries
            </p>
          </div>
          <div className="header-right">
            <div className="header-stats">
              <div className="stat-divider"></div>
              <div className="stat-item">
                <span className="stat-number">{stats.totalProjects}</span>
                <span className="stat-label">Projects</span>
              </div>
              <div className="stat-divider"></div>
              <div className="stat-item">
                <span className="stat-number">{stats.totalInstitutions}</span>
                <span className="stat-label">Institutions</span>
              </div>
              <div className="stat-divider"></div>
              <div className="stat-item">
                <span className="stat-number">{stats.totalPriorityCrops}</span>
                <span className="stat-label">Priority Crops</span>
              </div>
              <div className="stat-divider"></div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Section */}
      <section className="map-section">
        <div className="map-grid">

          {/* Map Column */}
          <div className="map-column">
            <div className="map-wrapper">
              <div className="map-container" ref={mapRef}>
                <AfricaMap
                  selectedCountry={selectedCountry}
                  onCountryClick={handleCountryClick}
                  onCountryHover={handleCountryHover}
                  onCountryLeave={handleCountryLeave}
                  countryData={countryData}
                  hoveredCountry={hoveredCountry}
                />
              </div>

              {/* Legend */}
              <div className="map-legend">
                <div className="legend-header">
                  <span>Existence of GEd Guidelines / Regulations</span>
                </div>
                <div className="legend-items">
                  <div className="legend-item">
                    <span className="legend-color advanced"></span>
                    <div className="legend-info">
                      <strong>Published</strong>
                    </div>
                  </div>
                  <div className="legend-item">
                    <span className="legend-color intermediate"></span>
                    <div className="legend-info">
                      <strong>At Drafting/Validation</strong>
                    </div>
                  </div>
                  <div className="legend-item">
                    <span className="legend-color foundational"></span>
                    <div className="legend-info">
                      <strong>Not Available</strong>
                    </div>
                  </div>
                </div>
                <div className="legend-note">
                  <span>Click any country for detailed information</span>
                </div>
              </div>
            </div>
          </div>

          {/* Content Column */}
          <div className="content-column">
            {!selectedCountry || !displayData ? (
              <div className="empty-state">
                <h3>Select a Country</h3>
                <p>Click on any highlighted country on the map to explore its genome editing progress, readiness score, and key statistics.</p>
                <div className="empty-hint">
                  <span>Hover for country names</span>
                </div>
              </div>
            ) : (
              <div className="country-panel">
                <div className="panel-header">
                  <div className="country-title">
                    <span className="country-flag">{displayData.flag_emoji}</span>
                    <h2>{displayData.name}</h2>
                  </div>
                  <button
                    className="close-button"
                    onClick={() => {
                      setSelectedCountry(null);
                      setSelectedCountryData(null);
                      window.location.hash = '';
                    }}
                    aria-label="Close country details"
                  >
                    ✕
                  </button>
                </div>

                <div className="panel-body">
                  {/* Biosafety Status */}
                  <div className="biosafety-section">
                    <div className="biosafety-item">
                      <div className="biosafety-content">
                        <span>GEd Guidelines/Regulations</span>
                        <span className="biosafety-value">
                          {getBiosafetyStatusLabel(displayData.biosafetyStatus)}
                        </span>
                      </div>
                    </div>
                    {displayData.classificationApproach && displayData.classificationApproach !== 'Not specified' && (
                      <div className="biosafety-item">
                        <div className="biosafety-content">
                          <span className="biosafety-label">Classification</span>
                          <span className="biosafety-value">{displayData.classificationApproach}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Stats Grid - Projects & Institutions */}
                  <div className="stats-grid">
                    <div className="stat-block">
                      <span className="stat-number">{displayData.projects || 0}</span>
                      <span className="stat-label">Projects</span>
                    </div>
                    <div className="stat-block">
                      <span className="stat-number">{displayData.institutions || 0}</span>
                      <span className="stat-label">Institutions</span>
                    </div>
                  </div>

                  {/* Additional Info from API */}
                  {displayData.internationalAlignment && (
                    <div className="international-section">
                      <h4>International Alignment</h4>
                      <p>{displayData.internationalAlignment}</p>
                    </div>
                  )}

                  {/* Country Overview */}
                  <div className="overview-section">
                    <h4>Country Overview</h4>
                    {displayData.notes ? (
                      <p>{displayData.notes}</p>
                    ) : (
                      <p>
                        {displayData.name} demonstrates a genome editing readiness score of
                        <strong> {Math.round(displayData.readinessScore * 100)}%</strong>,
                        placing it at the <strong>{getReadinessLevel(displayData.readinessScore).label.toLowerCase()}</strong> level.
                        {displayData.projects > 0 && ` With ${displayData.projects} active projects`}
                        {displayData.priorityCrops.length > 0 && ` and ${displayData.priorityCrops.length} priority crops identified for genome editing`}
                        {displayData.projects > 0 || displayData.priorityCrops.length > 0 ? ', the country shows growing engagement in genome editing.' : '.'}
                      </p>
                    )}
                  </div>

                  {/* ===== PRIORITY CROPS LIST ===== */}
                  <div className="priority-crops-section">
                    <h4>
                      Priority Crops
                      <span className="crop-count-badge">
                        {displayData.priorityCrops.length}
                      </span>
                    </h4>

                    {cropsLoading ? (
                      <p className="muted">Loading priority crops…</p>
                    ) : displayData.priorityCrops.length === 0 ? (
                      <p className="muted">No priority crops recorded for this country.</p>
                    ) : (
                      <ul className="priority-crops-list">
                        {displayData.priorityCrops.map(crop => (
                          <li key={crop.id} className="priority-crop-item">
                            <div className="crop-header">
                              <span className="crop-name">
                                {crop.organism_name}
                                {crop.organism_scientific && (
                                  <em className="crop-scientific"> ({crop.organism_scientific})</em>
                                )}
                              </span>
                              {crop.ged_potential_display && (
                                <span
                                  className={`crop-potential ${crop.ged_potential_badge_class || getGedPotentialBadgeClass(crop.ged_potential)}`}
                                >
                                  {crop.ged_potential_display}
                                </span>
                              )}
                            </div>

                            {crop.trait_improvement && (
                              <p className="crop-traits">
                                <strong>Target traits:</strong> {crop.trait_improvement}
                              </p>
                            )}

                            {crop.socio_economic_importance && (
                              <p className="crop-importance">
                                <strong>Importance:</strong> {crop.socio_economic_importance}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Tooltip */}
      {tooltip.visible && (
        <div
          className="map-tooltip"
          style={{
            position: 'fixed',
            top: tooltip.y,
            left: tooltip.x,
            transform: 'translateX(-50%)'
          }}
        >
          {tooltip.text}
        </div>
      )}
    </div>
  );
};

export default InteractiveMap;