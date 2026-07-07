// services/apiService.js

const API_BASE_URL = 'https://www.genome.africa/api/v1';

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
      // Return empty data instead of throwing for 404s
      if (error.message.includes('404')) {
        return { results: [], count: 0 };
      }
      throw error;
    }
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

  // Helper to clean empty params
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

  async getCountry(id) {
    return this.fetch(`/countries/${id}/`);
  }

  /**
   * Get comprehensive country statistics including:
   * - Projects per country
   * - Priority crops per country
   * - Institutions and experts per country
   * - GEd potential breakdowns
   * - Status breakdowns
   * - Readiness distribution
   * 
   * Endpoint: GET /api/v1/countries/stats/
   * 
   * If the endpoint doesn't exist, this will calculate stats from the countries endpoint
   */
  async getCountryStats() {
    try {
      // Try to fetch from the stats endpoint first
      const stats = await this.fetch('/countries/stats/');
      
      // If we got valid stats with data, return them
      if (stats && (stats.total_projects !== undefined || stats.total_countries !== undefined)) {
        return stats;
      }
      
      // Otherwise, calculate stats from countries endpoint
      console.log('Stats endpoint not available, calculating from countries data...');
      const countriesData = await this.getCountries({ limit: 200 });
      const countries = countriesData.results || countriesData || [];
      
      // Calculate stats
      const totalProjects = countries.reduce((sum, c) => sum + (c.active_projects || 0), 0);
      const totalPriorityCrops = countries.reduce((sum, c) => sum + (c.priority_crops_count || 0), 0);
      const totalInstitutions = countries.reduce((sum, c) => sum + (c.institutions_count || 0), 0);
      
      // Build per-country stats
      const projectsPerCountry = {};
      const priorityCropsPerCountry = {};
      const institutionsPerCountry = {};
      
      countries.forEach(c => {
        projectsPerCountry[c.name] = c.active_projects || 0;
        priorityCropsPerCountry[c.name] = c.priority_crops_count || 0;
        institutionsPerCountry[c.name] = c.institutions_count || 0;
      });
      
      // Readiness distribution
      const readinessDistribution = {
        high: 0,
        medium: 0,
        low: 0
      };
      
      countries.forEach(c => {
        const score = c.readiness_score || 0;
        if (score >= 0.7) readinessDistribution.high++;
        else if (score >= 0.4) readinessDistribution.medium++;
        else readinessDistribution.low++;
      });
      
      // Biosafety status distribution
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
      // Return empty stats as fallback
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

  /**
   * Get projects for a specific country
   * Endpoint: GET /api/v1/countries/{id}/projects/
   * 
   * @param {number} id - Country ID
   * @param {Object} params - Query parameters
   * @param {string} params.status - Filter by status (planning, rd, cft, commercial, completed, suspended)
   * @param {string} params.technology - Filter by technology
   * @param {number} params.page - Page number
   * @param {number} params.page_size - Items per page
   */
  async getCountryProjects(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/projects/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get priority crops for a specific country
   * Endpoint: GET /api/v1/countries/{id}/priority_crops/
   * 
   * @param {number} id - Country ID
   * @param {Object} params - Query parameters
   * @param {string} params.ged_potential - Filter by GEd potential (High, Medium, Low)
   * @param {number} params.organism - Filter by organism ID
   * @param {string} params.sort_by - Sort field (display_order, organism__common_name)
   */
  async getCountryPriorityCrops(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/priority_crops/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get regulatory framework for a specific country
   * Endpoint: GET /api/v1/countries/{id}/regulatory_framework/
   */
  async getCountryRegulatoryFramework(id) {
    return this.fetch(`/countries/${id}/regulatory_framework/`);
  }

  /**
   * Get institutions for a specific country
   * Endpoint: GET /api/v1/countries/{id}/institutions/
   * 
   * @param {number} id - Country ID
   * @param {Object} params - Query parameters
   * @param {string} params.type - Filter by institution type
   * @param {boolean} params.is_active - Filter by active status
   * @param {string} params.sort_by - Sort field
   */
  async getCountryInstitutions(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/institutions/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get experts for a specific country
   * Endpoint: GET /api/v1/countries/{id}/experts/
   * 
   * @param {number} id - Country ID
   * @param {Object} params - Query parameters
   * @param {string} params.sector - Filter by sector
   * @param {boolean} params.is_verified - Filter by verification status
   * @param {string} params.sort_by - Sort field
   */
  async getCountryExperts(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/experts/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get publications for a specific country
   * Endpoint: GET /api/v1/countries/{id}/publications/
   * 
   * @param {number} id - Country ID
   * @param {Object} params - Query parameters
   * @param {string} params.type - Filter by publication type
   * @param {string} params.topic - Filter by topic
   * @param {number} params.year - Filter by year
   * @param {number} params.page - Page number
   * @param {number} params.page_size - Items per page
   */
  async getCountryPublications(id, params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/countries/${id}/publications/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get organisms for a specific country
   * Endpoint: GET /api/v1/countries/{id}/organisms/
   */
  async getCountryOrganisms(id) {
    return this.fetch(`/countries/${id}/organisms/`);
  }

  /**
   * Get country stats by region
   * Endpoint: GET /api/v1/countries/region_stats/
   */
  async getRegionStats() {
    return this.fetch('/countries/region_stats/');
  }

  /**
   * Get top countries by readiness score
   * Endpoint: GET /api/v1/countries/top_readiness/
   * 
   * @param {number} limit - Number of countries to return (default: 10)
   */
  async getTopReadinessCountries(limit = 10) {
    return this.fetch(`/countries/top_readiness/?limit=${limit}`);
  }

  /**
   * Compare multiple countries
   * Endpoint: POST /api/v1/countries/compare/
   * 
   * @param {Array} countryIds - Array of country IDs to compare
   */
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

  // ============ FUNDING ENDPOINTS ============
  async getFunding(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/funding/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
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

  /**
   * Fetch all institutions with automatic pagination
   * This will fetch all pages of institutions and return the complete list
   * 
   * @param {Object} params - Query parameters (will be applied to each page)
   * @param {number} params.limit - Items per page (default: 100)
   * @param {number} params.offset - Starting offset (will be handled automatically)
   * @param {number} maxPages - Maximum number of pages to fetch (default: 20)
   * @returns {Promise<Array>} Complete list of all institutions
   */
  async getAllInstitutions(params = {}, maxPages = 20) {
    const pageSize = params.limit || 100;
    let allInstitutions = [];
    let page = 1;
    let nextPage = null;
    
    // Remove limit from params to avoid overriding pagination
    const { limit, ...cleanParams } = this.cleanParams(params);
    
    do {
      const offset = (page - 1) * pageSize;
      const response = await this.getInstitutions({
        ...cleanParams,
        limit: pageSize,
        offset: offset
      });
      
      const institutions = response.results || response || [];
      allInstitutions = [...allInstitutions, ...institutions];
      
      nextPage = response.next;
      page++;
      
      // Safety limit to prevent infinite loops
      if (page > maxPages) {
        console.warn(`Reached max pages (${maxPages}) when fetching institutions`);
        break;
      }
      
    } while (nextPage);
    
    return allInstitutions;
  }

  // ============ DASHBOARD ENDPOINTS ============
  async getDashboardStats() {
    try {
      // Try to get stats from projects endpoint as fallback
      const projects = await this.getProjects({ limit: 1 });
      const countries = await this.getCountries();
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

  async getFeaturedTraining() {
    return this.fetch('/training-capacities/featured/');
  }

  async getInfrastructureAssessments(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/infrastructure-assessments/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  async getInfrastructureAssessment(id) {
    return this.fetch(`/infrastructure-assessments/${id}/`);
  }

  async getInfrastructureAssessmentsByCountry(code) {
    return this.fetch(`/infrastructure-assessments/by_country/?code=${code}`);
  }

  // ============ PRIORITY CROPS ENDPOINTS ============
  /**
   * Get national priority crops that could benefit from GEd technology
   * Endpoint: GET /api/v1/priority-crops/
   * 
   * @param {Object} params - Query parameters
   * @param {number} params.country - Filter by country ID
   * @param {number} params.organism - Filter by organism ID
   * @param {string} params.ged_potential - Filter by GEd potential (High, Medium, Low)
   * @param {number} params.limit - Number of results per page
   * @param {number} params.offset - Pagination offset
   * @returns {Promise<Object>} Priority crops data
   */
  async getPriorityCrops(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Get statistics about priority crops
   * Endpoint: GET /api/v1/priority-crops/stats/
   * 
   * @param {Object} params - Query parameters for filtering
   * @returns {Promise<Object>} Priority crops statistics
   */
  async getPriorityCropsStats(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-crops/stats/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  /**
   * Fetch all priority crops with automatic pagination
   * 
   * @param {Object} params - Query parameters
   * @param {number} maxPages - Maximum number of pages to fetch (default: 10)
   * @returns {Promise<Array>} Complete list of all priority crops
   */
  async getAllPriorityCrops(params = {}, maxPages = 10) {
    const pageSize = params.limit || 100;
    let allCrops = [];
    let page = 1;
    let nextPage = null;
    
    const { limit, ...cleanParams } = this.cleanParams(params);
    
    do {
      const offset = (page - 1) * pageSize;
      const response = await this.getPriorityCrops({
        ...cleanParams,
        limit: pageSize,
        offset: offset
      });
      
      const crops = response.results || response || [];
      allCrops = [...allCrops, ...crops];
      
      nextPage = response.next;
      page++;
      
      if (page > maxPages) {
        console.warn(`Reached max pages (${maxPages}) when fetching priority crops`);
        break;
      }
      
    } while (nextPage);
    
    return allCrops;
  }

  // ============ PRIORITY LIVESTOCK ENDPOINT (Future) ============
  /**
   * Get national priority livestock that could benefit from GEd technology
   * Endpoint: GET /api/v1/priority-livestock/ (Future)
   * 
   * @param {Object} params - Query parameters
   * @returns {Promise<Object>} Priority livestock data
   */
  async getPriorityLivestock(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-livestock/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  // ============ PRIORITY AGROFORESTRY ENDPOINT (Future) ============
  /**
   * Get national priority agroforestry species that could benefit from GEd technology
   * Endpoint: GET /api/v1/priority-agroforestry/ (Future)
   * 
   * @param {Object} params - Query parameters
   * @returns {Promise<Object>} Priority agroforestry data
   */
  async getPriorityAgroforestry(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-agroforestry/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  // ============ PRIORITY FISHERIES ENDPOINT (Future) ============
  /**
   * Get national priority fisheries that could benefit from GEd technology
   * Endpoint: GET /api/v1/priority-fisheries/ (Future)
   * 
   * @param {Object} params - Query parameters
   * @returns {Promise<Object>} Priority fisheries data
   */
  async getPriorityFisheries(params = {}) {
    const cleanParams = this.cleanParams(params);
    const queryString = new URLSearchParams(cleanParams).toString();
    const endpoint = `/priority-fisheries/${queryString ? `?${queryString}` : ''}`;
    return this.fetch(endpoint);
  }

  // ============ COMBINED PRIORITY AGRICULTURE ENDPOINT ============
  /**
   * Get all priority agriculture items (crops, livestock, agroforestry, fisheries)
   * Combines data from multiple endpoints
   * 
   * @param {Object} params - Query parameters
   * @param {number} params.country - Filter by country ID
   * @returns {Promise<Object>} Combined priority agriculture data
   */
  async getPriorityAgriculture(params = {}) {
    const countryId = params.country;
    
    try {
      const [crops, livestock, agroforestry, fisheries] = await Promise.all([
        this.getAllPriorityCrops({ country: countryId }),
        this.getPriorityLivestock({ country: countryId, limit: 200 }),
        this.getPriorityAgroforestry({ country: countryId, limit: 200 }),
        this.getPriorityFisheries({ country: countryId, limit: 200 })
      ]);

      return {
        crops: crops || [],
        livestock: livestock.results || livestock || [],
        agroforestry: agroforestry.results || agroforestry || [],
        fisheries: fisheries.results || fisheries || [],
        total: (crops || []).length + 
               (livestock.results || livestock || []).length + 
               (agroforestry.results || agroforestry || []).length + 
               (fisheries.results || fisheries || []).length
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