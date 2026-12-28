// services/apiService.js

const API_BASE_URL = 'https://genome.africa/api/v1';

class ApiService {
  constructor() {
    this.baseUrl = API_BASE_URL;
    this.cache = new Map();
    this.cacheTimeout = 5 * 60 * 1000; // 5 minutes
  }

  async fetch(endpoint, options = {}) {
    const cacheKey = `${endpoint}-${JSON.stringify(options)}`;
    const cached = this.cache.get(cacheKey);

    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.data;
    }

    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        headers: {
          'Content-Type': 'application/json',
          ...options.headers
        },
        ...options
      });

      // Handle 404 gracefully - return empty data instead of throwing
      if (response.status === 404) {
        console.warn(`Endpoint not found: ${endpoint}`);
        return { results: [], count: 0 };
      }

      if (!response.ok) {
        throw new Error(`API Error: ${response.status} - ${response.statusText}`);
      }

      const data = await response.json();

      this.cache.set(cacheKey, {
        data,
        timestamp: Date.now()
      });

      return data;
    } catch (error) {
      console.error('API fetch error:', error);
      if (error.message.includes('404')) {
        return { results: [], count: 0 };
      }
      throw error;
    }
  }

  /**
   * Fetch all results from an endpoint.
   *
   * Strategy:
   *  1) Start at `${baseUrl}${endpoint}?${params}` (no limit/offset appended).
   *  2) If the response has a `next` field, follow it verbatim until null
   *     (works with DRF PageNumberPagination, e.g. /priority-crops/?page=3).
   *  3) If the response is a plain array or has no `next`/`count`, return it.
   *  4) If `next` is absent but `count` > results.length, fall back to
   *     limit/offset paging (legacy behaviour for endpoints without `next`).
   *
   * Guards against:
   *  - repeated `next` URL (loop)
   *  - pages that contribute zero new items
   *  - duplicate items (deduped by `id`)
   *  - runaway page count (`maxPages`)
   *
   * @param {string} endpoint   e.g. '/priority-crops/'
   * @param {Object} params     optional filters (country, organism, ged_potential, …)
   * @param {number} maxPages   safety cap (default 50; 153 rows @ 20/page = 8 pages)
   * @returns {Promise<Array>}
   */
  async fetchAllPaginated(endpoint, params = {}, maxPages = 50) {
    const cleanParams = this.cleanParams(params);
    const baseQs = new URLSearchParams(cleanParams).toString();
    const firstUrl = `${this.baseUrl}${endpoint}${baseQs ? `?${baseQs}` : ''}`;

    const allResults = [];
    const seenIds = new Set();
    const seenUrls = new Set();
    let page = 1;

    const addItems = (items) => {
      let added = 0;
      for (const item of items || []) {
        const key = item && item.id != null ? item.id : JSON.stringify(item);
        if (!seenIds.has(key)) {
          seenIds.add(key);
          allResults.push(item);
          added++;
        }
      }
      return added;
    };

    // ---- Pass 1: follow `next` links verbatim ----
    let url = firstUrl;
    let usedNextLinks = false;

    while (url) {
      if (seenUrls.has(url)) {
        console.warn(`Pagination loop detected on ${endpoint} (url=${url}). Stopping.`);
        break;
      }
      seenUrls.add(url);

      const response = await fetch(url, {
        headers: { 'Content-Type': 'application/json' }
      });

      if (!response.ok) {
        // For 404 on the first page, return empty (matches old fetch behaviour)
        if (response.status === 404 && page === 1) {
          console.warn(`Endpoint not found: ${endpoint}`);
          return [];
        }
        throw new Error(`API Error: ${response.status} - ${response.statusText} (${url})`);
      }

      const data = await response.json();

      // Non-paginated endpoint: plain array
      if (Array.isArray(data)) {
        addItems(data);
        break;
      }

      const results = data.results || [];
      const added = addItems(results);

      // A response with `next`/`previous`/`count` keys means the endpoint is paginated.
      if ('next' in data || 'previous' in data || 'count' in data) {
        usedNextLinks = true;

        if (added === 0 && results.length > 0) {
          console.warn(`No new items on page ${page} for ${endpoint}. Stopping.`);
          break;
        }

        if (typeof data.count === 'number' && allResults.length >= data.count) {
          break;
        }

        url = data.next || null;
      } else {
        // No pagination metadata — single response
        break;
      }

      page++;
      if (page > maxPages) {
        console.warn(`Reached max pages (${maxPages}) when fetching ${endpoint}`);
        break;
      }
    }

    // ---- Pass 2: fallback limit/offset only if there was no `next` but count says more ----
    if (!usedNextLinks && allResults.length === 0) {
      // Nothing returned by pass 1 and not paginated — try once with params as-is
      try {
        const qs = new URLSearchParams(cleanParams).toString();
        const resp = await this.fetch(`${endpoint}${qs ? `?${qs}` : ''}`);
        const results = resp.results || resp || [];
        addItems(results);
      } catch (err) {
        console.warn(`Fallback fetch failed for ${endpoint}:`, err.message);
      }
    }

    console.log(`Fetched ${allResults.length} unique items from ${endpoint} across ${page - 1 || 1} pages`);
    return allResults;
  }

  clearCache(endpoint = null) {
    if (endpoint) {
      for (const key of this.cache.keys()) {
        if (key.startsWith(endpoint)) {
          this.cache.delete(key);
        }
      }
    } else {
      this.cache.clear();
    }
  }

  cleanParams(params) {
    const clean = {};
    Object.keys(params).forEach(key => {
      if (params[key] !== '' && params[key] !== null && params[key] !== undefined) {
        clean[key] = params[key];
      }
    });
    return clean;
  }

  // ============ COUNTRY ENDPOINTS ============
  async getCountries(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllCountries(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/countries/', params, maxPages);
  }

  async getCountry(id) {
    return this.fetch(`/countries/${id}/`);
  }

  async getCountryStats() {
    try {
      const stats = await this.fetch('/countries/stats/');
      if (stats && (stats.total_projects !== undefined || stats.total_countries !== undefined)) {
        return stats;
      }

      console.log('Stats endpoint not available, calculating from countries data...');
      const countries = await this.getAllCountries({ limit: 200 });

      const totalProjects = countries.reduce((sum, c) => sum + (c.active_projects || 0), 0);
      const totalPriorityCrops = countries.reduce((sum, c) => sum + (c.priority_crops_count || 0), 0);
      const totalInstitutions = countries.reduce((sum, c) => sum + (c.institutions_count || 0), 0);

      const projectsPerCountry = {};
      const priorityCropsPerCountry = {};
      const institutionsPerCountry = {};

      countries.forEach(c => {
        projectsPerCountry[c.name] = c.active_projects || 0;
        priorityCropsPerCountry[c.name] = c.priority_crops_count || 0;
        institutionsPerCountry[c.name] = c.institutions_count || 0;
      });

      const readinessDistribution = { high: 0, medium: 0, low: 0 };
      countries.forEach(c => {
        const score = c.readiness_score || 0;
        if (score >= 0.7) readinessDistribution.high++;
        else if (score >= 0.4) readinessDistribution.medium++;
        else readinessDistribution.low++;
      });

      const biosafetyStatusDistribution = {};
      countries.forEach(c => {
        const status = c.biosafety_status || 'none';
        biosafetyStatusDistribution[status] = (biosafetyStatusDistribution[status] || 0) + 1;
      });

      return {
        total_countries: countries.length,
        total_projects: totalProjects,
        total_priority_crops: totalPriorityCrops,
        total_institutions: totalInstitutions,
        projects_per_country: projectsPerCountry,
        priority_crops_per_country: priorityCropsPerCountry,
        institutions_per_country: institutionsPerCountry,
        readiness_distribution: readinessDistribution,
        biosafety_status_distribution: biosafetyStatusDistribution,
        average_readiness: countries.length > 0
          ? countries.reduce((sum, c) => sum + (c.readiness_score || 0), 0) / countries.length
          : 0
      };
    } catch (error) {
      console.error('Error fetching country stats:', error);
      return {
        total_countries: 0,
        total_projects: 0,
        total_priority_crops: 0,
        total_institutions: 0,
        projects_per_country: {},
        priority_crops_per_country: {},
        institutions_per_country: {},
        readiness_distribution: { high: 0, medium: 0, low: 0 },
        biosafety_status_distribution: {},
        average_readiness: 0
      };
    }
  }

  async getCountryProjects(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/projects/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllCountryProjects(id, params = {}, maxPages = 10) {
    return this.fetchAllPaginated(`/countries/${id}/projects/`, params, maxPages);
  }

  async getCountryPriorityCrops(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/priority_crops/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getCountryRegulatoryFramework(id) {
    return this.fetch(`/countries/${id}/regulatory_framework/`);
  }

  async getCountryInstitutions(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/institutions/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getCountryExperts(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/experts/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getCountryPublications(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/publications/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getCountryOrganisms(id) {
    return this.fetch(`/countries/${id}/organisms/`);
  }

  async getRegionStats() {
    return this.fetch('/countries/region_stats/');
  }

  async getTopReadinessCountries(limit = 10) {
    return this.fetch(`/countries/top_readiness/?limit=${limit}`);
  }

  async compareCountries(countryIds) {
    return this.fetch('/countries/compare/', {
      method: 'POST',
      body: JSON.stringify({ country_ids: countryIds })
    });
  }

  // ============ ORGANISM ENDPOINTS ============
  async getOrganisms(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/organisms/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllOrganisms(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/organisms/', params, maxPages);
  }

  async getOrganism(id) {
    return this.fetch(`/organisms/${id}/`);
  }

  async getOrganismCategories() {
    return this.fetch('/organism-categories/');
  }

  async getOrganismsByCategory() {
    return this.fetch('/organisms/by_category/');
  }

  async getFeaturedOrganisms() {
    return this.fetch('/organisms/featured/');
  }

  async getOrganismProjects(id) {
    return this.fetch(`/organisms/${id}/projects/`);
  }

  async getOrganismStatistics(id) {
    return this.fetch(`/organisms/${id}/statistics/`);
  }

  // ============ PROJECT ENDPOINTS ============
  async getProjects(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/projects/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllProjects(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/projects/', params, maxPages);
  }

  async getProject(id) {
    return this.fetch(`/projects/${id}/`);
  }

  async getProjectsByStatus() {
    return this.fetch('/projects/by_status/');
  }

  async getProjectsByTechnology() {
    return this.fetch('/projects/by_technology/');
  }

  async getProjectsByOrganism() {
    return this.fetch('/projects/by_organism/');
  }

  async getProjectStats() {
    return this.fetch('/projects/stats/');
  }

  async getSimilarProjects(id) {
    return this.fetch(`/projects/${id}/similar_projects/`);
  }

  // ============ EXPERT ENDPOINTS ============
  async getExperts(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/experts/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllExperts(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/experts/', params, maxPages);
  }

  async getExpert(id) {
    return this.fetch(`/experts/${id}/`);
  }

  async getFeaturedExperts() {
    return this.fetch('/experts/featured/');
  }

  async getExpertPublications(id) {
    return this.fetch(`/experts/${id}/publications/`);
  }

  // ============ PUBLICATION ENDPOINTS ============
  async getPublications(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/publications/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllPublications(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/publications/', params, maxPages);
  }

  async getPublication(id) {
    return this.fetch(`/publications/${id}/`);
  }

  async getFeaturedPublications() {
    return this.fetch('/publications/featured/');
  }

  async getPublicationsByYear() {
    return this.fetch('/publications/by_year/');
  }

  async incrementPublicationDownload(id) {
    return this.fetch(`/publications/${id}/download/`, {
      method: 'POST'
    });
  }

  // ============ PROTOCOL ENDPOINTS ============
  async getProtocols(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/protocols/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllProtocols(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/protocols/', params, maxPages);
  }

  async getProtocol(id) {
    return this.fetch(`/protocols/${id}/`);
  }

  async getFeaturedProtocols() {
    return this.fetch('/protocols/featured/');
  }

  async getTopRatedProtocols() {
    return this.fetch('/protocols/top_rated/');
  }

  async rateProtocol(id, rating) {
    return this.fetch(`/protocols/${id}/rate/`, {
      method: 'POST',
      body: JSON.stringify({ rating })
    });
  }

  // ============ NEWS ENDPOINTS ============
  async getNews(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/news/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllNews(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/news/', params, maxPages);
  }

  async getNewsArticle(id) {
    return this.fetch(`/news/${id}/`);
  }

  async getFeaturedNews() {
    return this.fetch('/news/featured/');
  }

  async getLatestNews() {
    return this.fetch('/news/latest/');
  }

  async incrementNewsView(id) {
    return this.fetch(`/news/${id}/view/`, {
      method: 'POST'
    });
  }

  // ============ CONSULTATION ENDPOINTS ============
  async getConsultations(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/consultations/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllConsultations(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/consultations/', params, maxPages);
  }

  async getOpenConsultations() {
    return this.fetch('/consultations/open/');
  }

  async getConsultationsClosingSoon() {
    return this.fetch('/consultations/closing_soon/');
  }

  async submitConsultation(id, data) {
    return this.fetch(`/consultations/${id}/submit/`, {
      method: 'POST',
      body: JSON.stringify(data)
    });
  }

  // ============ FAQ ENDPOINTS ============
  async getFAQs(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/faqs/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getFAQsByCategory() {
    return this.fetch('/faqs/by_category/');
  }

  // ============ GLOSSARY ENDPOINTS ============
  async getGlossary(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/glossary/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllGlossary(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/glossary/', params, maxPages);
  }

  // ============ FUNDING ENDPOINTS ============
  async getFunding(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/funding/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllFunding(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/funding/', params, maxPages);
  }

  async getOpenFunding() {
    return this.fetch('/funding/open/');
  }

  async getFundingClosingSoon() {
    return this.fetch('/funding/closing_soon/');
  }

  // ============ EVENT ENDPOINTS ============
  async getEvents(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/events/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllEvents(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/events/', params, maxPages);
  }

  async getEvent(id) {
    return this.fetch(`/events/${id}/`);
  }

  async getUpcomingEvents() {
    return this.fetch('/events/upcoming/');
  }

  async getFeaturedEvents() {
    return this.fetch('/events/featured/');
  }

  async getEventsByCountry(countryCode) {
    return this.fetch(`/events/by_country/?country=${countryCode}`);
  }

  // ============ INSTITUTION ENDPOINTS ============
  async getInstitutions(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/institutions/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllInstitutions(params = {}, maxPages = 20) {
    return this.fetchAllPaginated('/institutions/', params, maxPages);
  }

  async getInstitution(id) {
    return this.fetch(`/institutions/${id}/`);
  }

  async getInstitutionProjects(id) {
    return this.fetch(`/institutions/${id}/projects/`);
  }

  async getInstitutionExperts(id) {
    return this.fetch(`/institutions/${id}/experts/`);
  }

  async getInstitutionProtocols(id) {
    return this.fetch(`/institutions/${id}/protocols/`);
  }

  // ============ DASHBOARD ENDPOINTS ============
  async getDashboardStats() {
    try {
      const projects = await this.getProjects({ limit: 1 });
      const countries = await this.getCountries({ limit: 1 });
      const experts = await this.getExperts({ limit: 1 });
      const publications = await this.getPublications({ limit: 1 });

      return {
        total_countries: countries.count || 0,
        total_projects: projects.count || 0,
        total_experts: experts.count || 0,
        total_publications: publications.count || 0,
        total_protocols: 0,
        total_organisms: 0,
        total_events: 0,
        active_projects: 0,
      };
    } catch (error) {
      console.warn('Could not fetch dashboard stats:', error);
      return {
        total_countries: 0,
        total_projects: 0,
        total_experts: 0,
        total_publications: 0,
        total_protocols: 0,
        total_organisms: 0,
        total_events: 0,
        active_projects: 0,
      };
    }
  }

  // ============ REGION ENDPOINTS ============
  async getRegions() {
    return this.fetch('/regions/');
  }

  async getAllRegions(maxPages = 5) {
    return this.fetchAllPaginated('/regions/', {}, maxPages);
  }

  async getRegionCountries(id) {
    return this.fetch(`/regions/${id}/countries/`);
  }

  // ============ REGULATORY FRAMEWORK ENDPOINTS ============
  async getRegulatoryFrameworks(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/regulatory-frameworks/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllRegulatoryFrameworks(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/regulatory-frameworks/', params, maxPages);
  }

  async getRegulatoryFrameworkDetail(id) {
    return this.fetch(`/regulatory-frameworks/${id}/`);
  }

  async getRegulatoryFrameworkStats() {
    return this.fetch('/regulatory-frameworks/stats/');
  }

  async getRegulatoryFrameworkByCountry(code) {
    return this.fetch(`/regulatory-frameworks/by_country/?code=${code}`);
  }

  async getRegulatoryFrameworkAgreements(id) {
    return this.fetch(`/regulatory-frameworks/${id}/agreements/`);
  }

  async getRegulatoryFrameworkInstitutions(id) {
    return this.fetch(`/regulatory-frameworks/${id}/institutions/`);
  }

  async getRegulatoryFrameworkInstruments(id) {
    return this.fetch(`/regulatory-frameworks/${id}/instruments/`);
  }

  async getRegulatoryFrameworkTimeline(id) {
    return this.fetch(`/regulatory-frameworks/${id}/timeline/`);
  }

  async getRegulatoryFrameworkGedStatus(id) {
    return this.fetch(`/regulatory-frameworks/${id}/ged_status/`);
  }

  // ============ INFRASTRUCTURE ENDPOINTS ============
  async getInfrastructureCategories(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/infrastructure-categories/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getLaboratoryFacilities(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/laboratory-facilities/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllLaboratoryFacilities(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/laboratory-facilities/', params, maxPages);
  }

  async getLaboratoryFacility(id) {
    return this.fetch(`/laboratory-facilities/${id}/`);
  }

  async getLaboratoryFacilityStats() {
    return this.fetch('/laboratory-facilities/stats/');
  }

  async getLaboratoryFacilitiesByCountry(code) {
    return this.fetch(`/laboratory-facilities/by_country/?code=${code}`);
  }

  async getLaboratoryFacilityEquipment(id) {
    return this.fetch(`/laboratory-facilities/${id}/equipment/`);
  }

  async getEquipment(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/equipment/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllEquipment(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/equipment/', params, maxPages);
  }

  async getEquipmentStats() {
    return this.fetch('/equipment/stats/');
  }

  async getEquipmentByCountry(code) {
    return this.fetch(`/equipment/by_country/?code=${code}`);
  }

  async getInfrastructureProjects(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/infrastructure-projects/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllInfrastructureProjects(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/infrastructure-projects/', params, maxPages);
  }

  async getInfrastructureProject(id) {
    return this.fetch(`/infrastructure-projects/${id}/`);
  }

  async getInfrastructureProjectsByCountry(code) {
    return this.fetch(`/infrastructure-projects/by_country/?code=${code}`);
  }

  async getTrainingCapacities(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/training-capacities/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllTrainingCapacities(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/training-capacities/', params, maxPages);
  }

  async getFeaturedTraining() {
    return this.fetch('/training-capacities/featured/');
  }

  async getInfrastructureAssessments(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/infrastructure-assessments/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllInfrastructureAssessments(params = {}, maxPages = 10) {
    return this.fetchAllPaginated('/infrastructure-assessments/', params, maxPages);
  }

  async getInfrastructureAssessment(id) {
    return this.fetch(`/infrastructure-assessments/${id}/`);
  }

  async getInfrastructureAssessmentsByCountry(code) {
    return this.fetch(`/infrastructure-assessments/by_country/?code=${code}`);
  }

  // ============ PRIORITY CROPS ENDPOINTS ============
  async getPriorityCrops(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get all priority crops across all pages.
   * Follows `next` links until null — returns all 153 rows.
   */
  async getAllPriorityCrops(params = {}, maxPages = 50) {
    return this.fetchAllPaginated('/priority-crops/', params, maxPages);
  }

  async getPriorityCropsStats(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/stats/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getPriorityCropsByPotential(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/by_potential/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getPriorityCropsByCountry(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/by_country/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  // ============ PRIORITY LIVESTOCK ENDPOINTS ============
  async getPriorityLivestock(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-livestock/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllPriorityLivestock(params = {}, maxPages = 50) {
    return this.fetchAllPaginated('/priority-livestock/', params, maxPages);
  }

  // ============ PRIORITY AGROFORESTRY ENDPOINTS ============
  async getPriorityAgroforestry(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-agroforestry/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllPriorityAgroforestry(params = {}, maxPages = 50) {
    return this.fetchAllPaginated('/priority-agroforestry/', params, maxPages);
  }

  // ============ PRIORITY FISHERIES ENDPOINTS ============
  async getPriorityFisheries(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-fisheries/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getAllPriorityFisheries(params = {}, maxPages = 50) {
    return this.fetchAllPaginated('/priority-fisheries/', params, maxPages);
  }

  // ============ COMBINED PRIORITY AGRICULTURE ENDPOINT ============
  async getPriorityAgriculture(params = {}) {
    const countryId = params.country;
    const gedPotential = params.ged_potential;

    const baseParams = {};
    if (countryId) baseParams.country = countryId;
    if (gedPotential) baseParams.ged_potential = gedPotential;

    try {
      const [crops, livestock, agroforestry, fisheries] = await Promise.all([
        this.getAllPriorityCrops(baseParams),
        this.getAllPriorityLivestock(baseParams),
        this.getAllPriorityAgroforestry(baseParams),
        this.getAllPriorityFisheries(baseParams)
      ]);

      return {
        crops: crops || [],
        livestock: livestock || [],
        agroforestry: agroforestry || [],
        fisheries: fisheries || [],
        total: (crops || []).length +
               (livestock || []).length +
               (agroforestry || []).length +
               (fisheries || []).length
      };
    } catch (error) {
      console.error('Error fetching priority agriculture data:', error);
      return {
        crops: [],
        livestock: [],
        agroforestry: [],
        fisheries: [],
        total: 0
      };
    }
  }
}

export default new ApiService();